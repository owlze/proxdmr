"""
AllStarLink v3 (ASL3) Container Orchestration Manager for ProxDMR
Manages isolated Docker containers for each user's AllStarLink node.
Communicates directly with the Docker Engine daemon via Unix Domain Socket (/var/run/docker.sock).
"""

import os
import sys
import time
import json
import socket
import logging
import shutil
import http.client
import re
import threading
from typing import Dict, Any, Optional, List, Tuple, Callable

logger = logging.getLogger("proxdmr.asl_containers")

# Константы путей
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
INSTANCES_DIR = os.path.join(DATA_DIR, "asl_instances")
HOST_DATA_DIR = os.getenv("HOST_DATA_DIR", "/opt/proxdmr/data")
DOCKER_SOCKET_PATH = os.getenv("DOCKER_SOCKET_PATH", "/var/run/docker.sock")
ASL_IMAGE = os.getenv("ASL_IMAGE", "proxdmr-asl3:latest")

# Порты
IAX_PORT_RANGE = (4569, 4700)
AMI_PORT_RANGE = (50380, 50500)

DEFAULT_DOCKERFILE_ASL3 = '''FROM debian:bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl ca-certificates procps net-tools iproute2 sox libncurses6 \
    && curl -fsSL https://repo.allstarlink.org/public/asl-apt-repos.deb12_all.deb -o /tmp/asl.deb \
    && dpkg -i /tmp/asl.deb \
    && rm -f /tmp/asl.deb \
    && apt-get update \
    && apt-get install -y --no-install-recommends \
    asl3-asterisk asl3-asterisk-modules asl3-asterisk-config asl3-update-nodelist \
    && apt-get clean && rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/*
RUN mkdir -p /etc/asterisk /var/log/asterisk /var/spool/asterisk /var/lib/asterisk /var/run/asterisk \
    && chown -R asterisk:asterisk /etc/asterisk /var/log/asterisk /var/spool/asterisk /var/lib/asterisk /var/run/asterisk
EXPOSE 4569/udp 5038/tcp
COPY docker-entrypoint-asl3.sh /usr/local/bin/docker-entrypoint-asl3.sh
RUN chmod +x /usr/local/bin/docker-entrypoint-asl3.sh
ENTRYPOINT ["/usr/local/bin/docker-entrypoint-asl3.sh"]
CMD ["asterisk", "-f", "-U", "asterisk", "-G", "asterisk"]
'''

DEFAULT_ENTRYPOINT_ASL3 = '''#!/bin/bash
set -e
mkdir -p /var/log/asterisk /var/spool/asterisk /var/lib/asterisk /var/run/asterisk /etc/asterisk
chown -R asterisk:asterisk /var/log/asterisk /var/spool/asterisk /var/lib/asterisk /var/run/asterisk 2>/dev/null || true
chmod -R a+rX /etc/asterisk 2>/dev/null || true
exec "$@"
'''


class DockerUnixConnection(http.client.HTTPConnection):
    """HTTPConnection поверх Unix Domain Socket для Docker Engine REST API"""
    def __init__(self, socket_path: str = DOCKER_SOCKET_PATH, timeout: float = 10.0):
        super().__init__("localhost", timeout=timeout)
        self.socket_path = socket_path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.socket_path)


class DockerClient:
    """Легковесный клиент Docker REST API без внешних тяжелых зависимостей"""
    def __init__(self, socket_path: str = DOCKER_SOCKET_PATH):
        self.socket_path = socket_path
        self._is_available: Optional[bool] = None

    def is_available(self) -> bool:
        if self._is_available is not None:
            return self._is_available
        if not os.path.exists(self.socket_path):
            self._is_available = False
            return False
        try:
            conn = DockerUnixConnection(self.socket_path, timeout=2.0)
            conn.request("GET", "/_ping")
            res = conn.getresponse()
            self._is_available = (res.status == 200)
            conn.close()
        except Exception as e:
            logger.warning(f"Docker socket unavailable at {self.socket_path}: {e}")
            self._is_available = False
        return self._is_available

    def _request(self, method: str, path: str, body: Optional[dict] = None) -> tuple[int, Any]:
        if not self.is_available():
            raise RuntimeError(f"Docker socket not accessible at {self.socket_path}")
        
        conn = DockerUnixConnection(self.socket_path, timeout=15.0)
        headers = {"Host": "localhost"}
        payload = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            payload = json.dumps(body)
            
        conn.request(method, path, body=payload, headers=headers)
        res = conn.getresponse()
        raw = res.read().decode("utf-8", errors="replace")
        conn.close()
        
        try:
            parsed = json.loads(raw) if raw else None
        except Exception:
            parsed = raw
            
        return res.status, parsed

    def list_containers(self, all_containers: bool = True) -> List[dict]:
        status, data = self._request("GET", f"/containers/json?all={1 if all_containers else 0}")
        if status == 200 and isinstance(data, list):
            return data
        return []

    def inspect_container(self, name_or_id: str) -> Optional[dict]:
        status, data = self._request("GET", f"/containers/{name_or_id}/json")
        if status == 200 and isinstance(data, dict):
            return data
        return None

    def resolve_host_environment(self) -> tuple[str, str]:
        """
        Dynamically resolves (host_data_dir, docker_network) by inspecting the current
        proxdmr container via Docker Socket. Works for /opt/proxdmr, /opt/proxdmr-demo,
        or any custom GitHub installation directory.
        """
        host_data = os.getenv("HOST_DATA_DIR", "").strip()
        net_name = os.getenv("DOCKER_NETWORK", "").strip()
        if host_data and net_name:
            return host_data, net_name

        try:
            self_id = socket.gethostname()
            info = self.inspect_container(self_id)
            if not info:
                for c in self.list_containers(all_containers=False):
                    names = [n.lstrip("/") for n in c.get("Names", [])]
                    if any(n.startswith("proxdmr") and "watchdog" not in n for n in names):
                        info = self.inspect_container(c["Id"])
                        break
            if info:
                if not host_data:
                    for m in info.get("Mounts", []):
                        dest = m.get("Destination", "").rstrip("/")
                        if dest.endswith("/src/data") or dest == "/app/src/data":
                            host_data = m.get("Source", "")
                            break
                if not net_name:
                    nets = list((info.get("NetworkSettings", {}).get("Networks") or {}).keys())
                    if nets:
                        net_name = nets[0]
        except Exception as e:
            logger.debug(f"Could not auto-resolve host environment from Docker socket: {e}")

        return (host_data or "/opt/proxdmr/data"), (net_name or "proxdmr_default")

    def get_image_id(self, image_name: str = ASL_IMAGE) -> str:
        if not self.is_available():
            return ""
        try:
            status, data = self._request("GET", f"/images/{image_name}/json")
            if status == 200 and isinstance(data, dict):
                return str(data.get("Id") or "")
        except Exception:
            pass
        return ""

    def image_exists(self, image_name: str = ASL_IMAGE) -> bool:
        return bool(self.get_image_id(image_name))

    def ensure_asl_image(self, image_name: str = ASL_IMAGE, force_rebuild: bool = False) -> bool:
        if not self.is_available():
            return False
        if not force_rebuild and self.image_exists(image_name):
            return True

        logger.info(f"Building ASL3 image {image_name} via Docker socket (force_rebuild={force_rebuild})...")
        import io
        import tarfile

        app_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        df_path = os.path.join(app_root, "Dockerfile.asl3")
        entry_path = os.path.join(app_root, "docker-entrypoint-asl3.sh")

        if os.path.exists(df_path):
            with open(df_path, "r", encoding="utf-8") as f:
                df_content = f.read()
        else:
            df_content = DEFAULT_DOCKERFILE_ASL3

        if os.path.exists(entry_path):
            with open(entry_path, "r", encoding="utf-8") as f:
                entry_content = f.read()
        else:
            entry_content = DEFAULT_ENTRYPOINT_ASL3

        df_bytes = df_content.replace("\r\n", "\n").encode("utf-8")
        entry_bytes = entry_content.replace("\r\n", "\n").encode("utf-8")

        tar_stream = io.BytesIO()
        with tarfile.open(fileobj=tar_stream, mode="w") as tar:
            ti_df = tarfile.TarInfo(name="Dockerfile")
            ti_df.size = len(df_bytes)
            ti_df.mode = 0o644
            tar.addfile(ti_df, io.BytesIO(df_bytes))

            ti_entry = tarfile.TarInfo(name="docker-entrypoint-asl3.sh")
            ti_entry.size = len(entry_bytes)
            ti_entry.mode = 0o755
            tar.addfile(ti_entry, io.BytesIO(entry_bytes))

        tar_data = tar_stream.getvalue()

        try:
            conn = DockerUnixConnection(self.socket_path, timeout=300.0)
            headers = {
                "Host": "localhost",
                "Content-Type": "application/x-tar",
                "Content-Length": str(len(tar_data))
            }
            build_qs = f"/build?t={image_name}&rm=1" + ("&nocache=1&pull=1" if force_rebuild else "")
            conn.request("POST", build_qs, body=tar_data, headers=headers)
            res = conn.getresponse()
            raw = res.read().decode("utf-8", errors="replace")
            conn.close()
            logger.info(f"Docker build response status: {res.status}")
            return self.image_exists(image_name)
        except Exception as e:
            logger.error(f"Failed to build image {image_name} via Docker socket: {e}")
            return False

    def rebuild_asl_image(self, image_name: str = ASL_IMAGE) -> bool:
        return self.ensure_asl_image(image_name=image_name, force_rebuild=True)

    def create_container(
        self,
        name: str,
        image: str,
        binds: List[str],
        port_bindings: Dict[str, List[Dict[str, str]]],
        memory_bytes: int = 134217728,  # 128 MB
        nano_cpus: int = 800000000,     # 0.8 CPU
        network_name: Optional[str] = None
    ) -> str:
        exposed_ports = {port: {} for port in port_bindings.keys()}
        if not network_name:
            _, network_name = self.resolve_host_environment()
        body = {
            "Image": image,
            "ExposedPorts": exposed_ports,
            "HostConfig": {
                "PortBindings": port_bindings,
                "Binds": binds,
                "Memory": memory_bytes,
                "NanoCpus": nano_cpus,
                "RestartPolicy": {"Name": "unless-stopped"}
            },
            "NetworkingConfig": {
                "EndpointsConfig": {
                    network_name: {}
                }
            }
        }
        status, data = self._request("POST", f"/containers/create?name={name}", body=body)
        if status in (200, 201) and isinstance(data, dict) and "Id" in data:
            return data["Id"]
        raise RuntimeError(f"Failed to create container {name} (status {status}): {data}")

    def update_container_resources(self, name_or_id: str, nano_cpus: int = 800000000) -> bool:
        try:
            status, _ = self._request("POST", f"/containers/{name_or_id}/update", body={"NanoCpus": nano_cpus})
            return status in (200, 204)
        except Exception:
            return False

    def start_container(self, name_or_id: str) -> bool:
        status, _ = self._request("POST", f"/containers/{name_or_id}/start")
        return status in (200, 204, 304)

    def stop_container(self, name_or_id: str, timeout: int = 2) -> bool:
        status, _ = self._request("POST", f"/containers/{name_or_id}/stop?t={timeout}")
        return status in (200, 204, 304)

    def restart_container(self, name_or_id: str, timeout: int = 2) -> bool:
        status, _ = self._request("POST", f"/containers/{name_or_id}/restart?t={timeout}")
        return status in (200, 204, 304)

    def remove_container(self, name_or_id: str, force: bool = True) -> bool:
        status, _ = self._request("DELETE", f"/containers/{name_or_id}?force={1 if force else 0}&v=1")
        return status in (200, 204, 404)

    def exec_command(self, name_or_id: str, cmd: List[str]) -> str:
        # 1. Create exec instance
        body = {
            "AttachStdout": True,
            "AttachStderr": True,
            "Cmd": cmd
        }
        status, data = self._request("POST", f"/containers/{name_or_id}/exec", body=body)
        if status not in (200, 201) or not isinstance(data, dict) or "Id" not in data:
            raise RuntimeError(f"Exec create failed: {data}")
        exec_id = data["Id"]

        # 2. Start exec
        start_body = {"Detach": False, "Tty": False}
        status, raw_output = self._request("POST", f"/exec/{exec_id}/start", body=start_body)
        if isinstance(raw_output, str):
            # Очистка мультиплексированных заголовков Docker stream (8 байт на чанк)
            clean_lines = []
            for line in raw_output.splitlines():
                clean_lines.append(line.strip())
            return "\n".join(clean_lines)
        return str(raw_output)


class ASLPortPool:
    """Менеджер выделения внешних портов для пользователей"""
    def __init__(self, ports_file: str = os.path.join(DATA_DIR, "asl_ports.json")):
        self.ports_file = ports_file
        self.allocations: Dict[str, Dict[str, int]] = {}
        self._load()

    def _load(self):
        if os.path.exists(self.ports_file):
            try:
                with open(self.ports_file, "r", encoding="utf-8") as f:
                    self.allocations = json.load(f)
            except Exception as e:
                logger.warning(f"Error loading {self.ports_file}: {e}")
                self.allocations = {}

    def _save(self):
        os.makedirs(os.path.dirname(self.ports_file), exist_ok=True)
        try:
            with open(self.ports_file, "w", encoding="utf-8") as f:
                json.dump(self.allocations, f, indent=2)
        except Exception as e:
            logger.error(f"Error saving {self.ports_file}: {e}")

    def allocate(self, instance_key: str, docker_client: Optional[DockerClient] = None) -> tuple[int, int]:
        if instance_key in self.allocations:
            item = self.allocations[instance_key]
            return item["iax_port"], item["ami_port"]

        used_iax = {v["iax_port"] for v in self.allocations.values()}
        used_ami = {v["ami_port"] for v in self.allocations.values()}

        # Учесть порты, занятые любыми Docker-контейнерами на хосте
        docker_used_ports = set()
        if docker_client and docker_client.is_available():
            try:
                for c in docker_client.list_containers(all_containers=True):
                    for port_info in c.get("Ports", []):
                        hp = port_info.get("PublicPort")
                        if hp:
                            docker_used_ports.add(int(hp))
            except Exception as e:
                logger.debug(f"Could not inspect docker ports: {e}")

        iax_port = None
        for p in range(IAX_PORT_RANGE[0], IAX_PORT_RANGE[1]):
            if p not in used_iax and p not in docker_used_ports and not self._is_port_in_use(p, "udp"):
                iax_port = p
                break

        ami_port = None
        for p in range(AMI_PORT_RANGE[0], AMI_PORT_RANGE[1]):
            if p not in used_ami and p not in docker_used_ports and not self._is_port_in_use(p, "tcp"):
                ami_port = p
                break

        if not iax_port or not ami_port:
            raise RuntimeError("Port pool exhausted for AllStarLink instances!")

        self.allocations[instance_key] = {"iax_port": iax_port, "ami_port": ami_port}
        self._save()
        return iax_port, ami_port

    def release(self, instance_key: str):
        if instance_key in self.allocations:
            del self.allocations[instance_key]
            self._save()

    @staticmethod
    def _is_port_in_use(port: int, proto: str = "udp") -> bool:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM if proto == "udp" else socket.SOCK_STREAM)
        try:
            s.bind(("0.0.0.0", port))
            s.close()
            return False
        except OSError:
            return True


class ASLConfigGenerator:
    """Генератор конфигураций Asterisk / app_rpt для ноды пользователя"""

    @staticmethod
    def generate_configs(
        target_dir: str,
        node_number: str,
        node_password: str = "",
        callsign: str = "",
        proxdmr_secret: str = "proxdmr_secret_iax",
        ami_secret: str = "proxdmr_ami_secret",
        iax_port: int = 4569,
        allow_incoming: bool = True,
    ) -> str:
        import hashlib
        os.makedirs(target_dir, exist_ok=True)
        clean_node = "".join(c for c in str(node_number or "1999") if c.isdigit()) or "1999"
        is_public_node = clean_node.isdigit() and int(clean_node) >= 2000 and clean_node not in ("9998", "9999")
        incoming_active = bool(allow_incoming and is_public_node)

        own_nodes_stanza = ""
        if clean_node != "1999":
            own_nodes_stanza = f"""[{clean_node}]
rxchannel = Local/pseudo
duplex = 0
hangtime = 0
althangtime = 0
holdofftelem = 1
telemdefault = 0
telemdynamic = 0
linkunkeyct = ct8
functions = functions
link_functions = functions
phone_functions = functions
telemetry = telemetry
morse = morse
statpost_program =
statpost_url =
tailmessagelist =
tailmessagetime = 0
tailsquashedlist =
tailsquashedtime = 0
idrecording =
idtalkover =
"""

        own_node_map_line = f"{clean_node} = radio@127.0.0.1/{clean_node},NONE\n" if clean_node != "1999" else ""

        # 1. rpt.conf
        rpt_content = f"""; Auto-generated rpt.conf for ProxDMR user node {clean_node}
[general]
node_lookup_method = dns

[nodes]
{own_node_map_line}1999 = radio@127.0.0.1/1999,NONE
9999 = radio@127.0.0.1/1999,NONE

{own_nodes_stanza}
[1999]
rxchannel = Local/pseudo
duplex = 0
hangtime = 50
althangtime = 50
holdofftelem = 1
telemdefault = 0
telemdynamic = 0
linkunkeyct = ct8
functions = functions
link_functions = functions
phone_functions = functions
telemetry = telemetry
morse = morse
statpost_program =
statpost_url =
tailmessagelist =
tailmessagetime = 0
tailsquashedlist =
tailsquashedtime = 0
idrecording = |iPARROT
idtalkover = |iPARROT

[functions]
1 = ilink,1
2 = ilink,2
3 = ilink,3
4 = ilink,4
5 = ilink,5
6 = ilink,6
7 = ilink,7
11 = ilink,11
12 = ilink,12
13 = ilink,13
15 = ilink,15
16 = ilink,16
70 = ilink,5
71 = ilink,11
72 = ilink,12
73 = ilink,6
76 = ilink,6

[telemetry]
ct1 = |t(350,0,100,2048)(500,0,100,2048)(660,0,100,2048)
ct2 = |t(660,0,100,2048)(500,0,100,2048)(350,0,100,2048)
ct8 = |t(350,0,100,2048)
remotemon = |t(1209,0,50,2048)
remotetx = |t(1633,0,50,2048)
cmdmode = |t(900,90,100,2048)

[morse]
speed = 20
frequency = 800
amplitude = 4096
idpause = 500
yawk = 1
"""
        with open(os.path.join(target_dir, "rpt.conf"), "w", encoding="utf-8", newline="\n") as f:
            f.write(rpt_content)

        # 2. rpt_http_registrations.conf (ASL3 native HTTPS registration; replaces deprecated IAX register =>)
        http_reg_line = ""
        if node_password and is_public_node:
            http_reg_line = f"register => {clean_node}:{node_password}@register.allstarlink.org\n"
        http_reg_content = f"""; Auto-generated ASL3 HTTP registration for node {clean_node}
[general]
register_interval = 180

[registrations]
{http_reg_line}"""
        with open(os.path.join(target_dir, "rpt_http_registrations.conf"), "w", encoding="utf-8", newline="\n") as f:
            f.write(http_reg_content)

        # 3. iax.conf (NO deprecated register =>; [radio] & [allstar-public] controlled by incoming_active)
        if incoming_active:
            radio_and_public_iax = """[radio]
type = user
context = radio-secure
disallow = all
allow = ulaw
allow = adpcm
allow = gsm
allow = slin
codecpriority = host
jitterbuffer = yes
transfer = no
requirecalltoken = no

[allstar-public]
type = user
context = allstar-public
auth = md5
secret = allstar
disallow = all
allow = ulaw
allow = adpcm
allow = gsm
codecpriority = host
transfer = no
requirecalltoken = no
"""
        else:
            radio_and_public_iax = """[radio]
type = friend
context = radio-secure
auth = plaintext
disallow = all
allow = ulaw
allow = slin
host = 127.0.0.1
jitterbuffer = no
transfer = no
requirecalltoken = no
"""

        iax_content = f"""; Auto-generated iax.conf for ProxDMR user node {clean_node}
[general]
bindport = 4569
bindaddr = 0.0.0.0
disallow = all
allow = ulaw
allow = adpcm
allow = g726aal2
allow = gsm
jitterbuffer = yes
forcejitterbuffer = yes
maxjitterbuffer = 300
resyncthreshold = 1000
maxjitterinterps = 15
delayreject = yes
autokill = 9000
calltokenoptional = 0.0.0.0/0.0.0.0

[proxdmr]
type = friend
context = iaxrpt
auth = md5
secret = {proxdmr_secret}
host = dynamic
disallow = all
allow = ulaw
jitterbuffer = no
transfer = no
requirecalltoken = no

{radio_and_public_iax}"""
        with open(os.path.join(target_dir, "iax.conf"), "w", encoding="utf-8", newline="\n") as f:
            f.write(iax_content)

        # 4. Pre-connect anti-bridging & peer-verification helper script (/etc/asterisk/asl_incoming_preempt.sh)
        preempt_script = f"""#!/bin/bash
# Zero-Overlap Anti-Bridging Preemption Guard for ProxDMR ASL3 Node {clean_node}
MODE="$1"
OWN_NODE="{clean_node}"
PEER_IP="$(printf '%s' "$2" | tr -cd '0-9.')"
CALLER_NUM="$(printf '%s' "$3" | tr -cd '0-9')"

if [ "$PEER_IP" = "127.0.0.1" ] || [ -z "$PEER_IP" ]; then
    exit 0
fi

# For incoming node-to-node calls ([radio-secure]), verify peer IP matches DNS nodes.allstarlink.org BEFORE dropping current link
if [ "$MODE" = "node" ]; then
    if [ -z "$CALLER_NUM" ] || [ "$CALLER_NUM" -lt 2000 ] 2>/dev/null; then
        exit 1
    fi
    LOOKUP_OUT="$(/usr/sbin/asterisk -rx "rpt lookup ${{CALLER_NUM}}" 2>/dev/null || true)"
    if ! printf '%s' "$LOOKUP_OUT" | grep -q "@${{PEER_IP}}"; then
        exit 1
    fi
fi

# Disconnect any active outbound/inbound app_rpt links BEFORE the new caller joins Rpt() (0ms overlap!)
/usr/sbin/asterisk -rx "rpt cmd ${{OWN_NODE}} ilink 6" >/dev/null 2>&1 || true
/usr/sbin/asterisk -rx "rpt fun ${{OWN_NODE}} *76" >/dev/null 2>&1 || true

# Hang up any OTHER external IAX2 channels (preserving local proxdmr bridge & the incoming caller's IP)
/usr/sbin/asterisk -rx "iax2 show channels" 2>/dev/null | while read -r line; do
    case "$line" in
        IAX2/*)
            CHAN="$(printf '%s' "$line" | awk '{{print $1}}')"
            case "$line" in
                *proxdmr*|*127.0.0.1*|*172.*) continue ;;
            esac
            if [ -n "$PEER_IP" ] && printf '%s' "$line" | grep -q "$PEER_IP"; then
                continue
            fi
            /usr/sbin/asterisk -rx "channel request hangup ${{CHAN}}" >/dev/null 2>&1 || true
            ;;
    esac
done

sleep 0.22
exit 0
"""
        preempt_path = os.path.join(target_dir, "asl_incoming_preempt.sh")
        with open(preempt_path, "w", encoding="utf-8", newline="\n") as f:
            f.write(preempt_script)
        try:
            os.chmod(preempt_path, 0o755)
        except Exception:
            pass

        # 5. extensions.conf (with ASL002 AppAuth & Zero-Overlap Preemption when incoming_active=True)
        iaxrpt_own_ext = (
            f"exten => {clean_node},1,Set(CALLERID(num)=LOCAL_PROXDMR)\n"
            f"same => n,Set(CALLERID(name)=LOCAL_PROXDMR)\n"
            f"same => n,Rpt({clean_node},X)\n"
            f"same => n,Hangup()\n"
        ) if clean_node != "1999" else ""
        if incoming_active:
            radio_and_public_ext = f"""[radio-secure]
exten => 1999,1,Rpt(1999)
same => n,Hangup()
exten => {clean_node},1,GotoIf($["${{CHANNEL(peerip)}}" = "127.0.0.1"]?connect)
same => n,Set(CLEAN_NUM=${{FILTER(0-9,${{CALLERID(num)}})}})
same => n,Set(CLEAN_IP=${{FILTER(0-9.,${{CHANNEL(peerip)}})}})
same => n,System(/bin/bash /etc/asterisk/asl_incoming_preempt.sh node ${{CLEAN_IP}} ${{CLEAN_NUM}})
same => n,GotoIf($["${{SYSTEMSTATUS}}" != "SUCCESS"]?hangit)
same => n(connect),Rpt({clean_node})
same => n(hangit),Hangup()

[allstar-public]
exten => s,1,Ringing()
same => n,Set(TOKEN=${{CUT(CALLERID(name),/,1)}})
same => n,Set(CALLSIGN=${{TOUPPER(${{CUT(CALLERID(name),/,2)}})}})
same => n,Set(RESP=${{CURL(https://api.allstarlink.org/v1/appauth/validate?t=${{TOKEN}}&u=${{CALLSIGN}})}})
same => n,GotoIf($["${{RESP:0:1}}" = "?"]?hangit)
same => n,GotoIf($["${{RESP:0:1}}" = ""]?hangit)
same => n,GotoIf($["${{RESP:0:5}}" != "OHYES"]?hangit)
same => n,Set(RCALLSIGN=${{RESP:5}})
same => n,ExecIf($["${{CALLSIGN}}" = ""]?Set(CALLSIGN=${{RCALLSIGN}}))
same => n,GotoIf($["${{RCALLSIGN}}" != "${{CALLSIGN}}"]?hangit)
same => n,Set(CLEAN_IP=${{FILTER(0-9.,${{CHANNEL(peerip)}})}})
same => n,System(/bin/bash /etc/asterisk/asl_incoming_preempt.sh appauth ${{CLEAN_IP}} 0)
same => n,Set(CALLERID(name)=${{CALLSIGN}})
same => n,Set(CALLERID(num)=0)
same => n,Wait(1)
same => n,Playback(rpt/connected-to&rpt/node,noanswer)
same => n,SayDigits({clean_node})
same => n,Rpt({clean_node},X)
same => n,Hangup()
same => n(hangit),Answer()
same => n,Wait(1)
same => n,Hangup()
exten => 9999,1,Goto(allstar-public,s,1)
"""
        else:
            own_radio_ext = f"exten => {clean_node},1,Rpt({clean_node})\n" if clean_node != "1999" else ""
            radio_and_public_ext = f"""[radio-secure]
{own_radio_ext}exten => 1999,1,Rpt(1999)
"""

        ext_content = f"""; Auto-generated extensions.conf for ProxDMR user node {clean_node}
[general]
static = yes
writeprotect = yes

[iaxrpt]
{iaxrpt_own_ext}exten => 1999,1,Set(CALLERID(num)=LOCAL_PROXDMR)
same => n,Set(CALLERID(name)=LOCAL_PROXDMR)
same => n,Rpt(1999,X)
same => n,Hangup()

{radio_and_public_ext}"""
        with open(os.path.join(target_dir, "extensions.conf"), "w", encoding="utf-8", newline="\n") as f:
            f.write(ext_content)

        # 6. manager.conf
        mgr_content = f"""; Auto-generated manager.conf for ProxDMR AMI control
[general]
enabled = yes
port = 5038
bindaddr = 0.0.0.0

[proxdmr_ami]
secret = {ami_secret}
read = system,call,log,verbose,command,agent,user,config
write = system,call,log,verbose,command,agent,user,config
"""
        with open(os.path.join(target_dir, "manager.conf"), "w", encoding="utf-8", newline="\n") as f:
            f.write(mgr_content)

        sig_raw = "\n---\n".join([rpt_content, http_reg_content, iax_content, preempt_script, ext_content, mgr_content])
        sig_hash = hashlib.sha256(sig_raw.encode("utf-8")).hexdigest()[:24]
        return sig_hash


class ASLContainerManager:
    """Главный оркестратор мультитенантных контейнеров AllStarLink v3"""

    def __init__(self):
        self.docker = DockerClient()
        self.port_pool = ASLPortPool()
        self._netstats_cache: Dict[str, Tuple[float, Dict[str, Dict[str, Any]]]] = {}
        self._last_known_node_stats: Dict[str, Dict[str, Any]] = {}
        self._xnode_cache: Dict[str, Tuple[float, str]] = {}
        self._nodes_fallback_cache: Dict[str, Tuple[float, str]] = {}
        self._last_full_hub_nodes: Dict[str, Tuple[str, float, List[Dict[str, Any]]]] = {}
        self._exec_locks: Dict[str, threading.Lock] = {}
        self._exec_locks_guard = threading.Lock()
        self._proc_locks: Dict[str, threading.RLock] = {}
        self._proc_locks_guard = threading.Lock()
        self._active_proc_count: Dict[str, int] = {}
        self._emergency_unlinking: set = set()

    def _instance_key(self, user_id: str, node_number: str) -> str:
        clean_user = "".join(c for c in str(user_id) if c.isalnum() or c in ("-", "_"))
        clean_node = "".join(c for c in str(node_number) if c.isdigit())
        return f"{clean_user}_{clean_node}"

    def _container_name(self, instance_key: str) -> str:
        return f"asl_{instance_key}"

    def _invalidate_xnode_cache(self, user_id: str, node_number: str) -> None:
        key = self._instance_key(user_id, node_number)
        self._xnode_cache.pop(key, None)
        self._nodes_fallback_cache.pop(key, None)
        self._last_full_hub_nodes.pop(key, None)

    def _get_proc_lock(self, user_id: str, node_number: str) -> threading.RLock:
        key = self._instance_key(user_id, node_number)
        with self._proc_locks_guard:
            lock = self._proc_locks.get(key)
            if lock is None:
                lock = threading.RLock()
                self._proc_locks[key] = lock
            return lock

    def _emergency_unlink_all(
        self,
        user_id: str,
        node_number: str,
        reason: str = "",
        linked_nodes: Optional[List[str]] = None,
    ) -> None:
        """Emergency full unlink (*73 / ilink 6 + hangup external IAX2 channels) to prevent bridging two hubs."""
        key = self._instance_key(user_id, node_number)
        if key in self._emergency_unlinking:
            return
        self._emergency_unlinking.add(key)
        try:
            logger.warning(
                f"[ASL-ANTI-BRIDGE] CRITICAL on #{node_number}: {reason} (nodes={linked_nodes}). Executing emergency full unlink!"
            )
            self._invalidate_xnode_cache(user_id, node_number)
            try:
                self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 6")
                self.execute_asterisk_cmd(user_id, node_number, f"rpt fun {node_number} *76")
                for raw_n in (linked_nodes or []):
                    n_clean = str(raw_n or "").strip()
                    if n_clean and n_clean.isdigit() and n_clean != str(node_number).strip():
                        self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 1 {n_clean}")
                        self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 11 {n_clean}")
                chan_out = self.execute_asterisk_cmd(user_id, node_number, "iax2 show channels")
                for line in (chan_out or "").splitlines():
                    if "172.18." in line or "IAX2/proxdmr" in line or "proxdmr" in line:
                        continue
                    parts = line.split()
                    if parts and parts[0].startswith("IAX2/"):
                        self.execute_asterisk_cmd(user_id, node_number, f"channel request hangup {parts[0]}")
            except Exception as exc:
                logger.warning(f"[ASL-ANTI-BRIDGE] Emergency unlink error on #{node_number}: {exc}")
            finally:
                self._invalidate_xnode_cache(user_id, node_number)
        finally:
            self._emergency_unlinking.discard(key)

    def enforce_single_link_guard(self, user_id: str, node_number: str, allowed_node: str = "") -> bool:
        """
        Strict Anti-Bridging pre-flight & invariant check.
        When allowed_node=='', ensures ZERO remote nodes and ZERO external IAX2 channels remain active.
        Returns True only when the container is verified clean; False if any foreign link refused to drop.
        """
        key = self._instance_key(user_id, node_number)
        allowed_clean = str(allowed_node or "").strip()
        with self._get_proc_lock(user_id, node_number):
            self._active_proc_count[key] = self._active_proc_count.get(key, 0) + 1
            try:
                self._invalidate_xnode_cache(user_id, node_number)
                links = self.get_connected_links(user_id, node_number)
                foreign = [
                    str(lk.get("node", "")).strip()
                    for lk in links
                    if str(lk.get("node", "")).strip() and str(lk.get("node", "")).strip() != allowed_clean
                ]
                has_ext_chan = False
                if not allowed_clean:
                    chan_check = self.get_iax_channel_state(user_id, node_number, None, "")
                    has_ext_chan = bool(chan_check.get("exists"))

                if not foreign and not has_ext_chan:
                    return True

                logger.warning(
                    f"[ASL-ANTI-BRIDGE] Foreign links={foreign} ext_chan={has_ext_chan} present on #{node_number} "
                    f"(allowed='{allowed_clean or 'NONE'}'). Disconnecting before continuing..."
                )
                if not allowed_clean:
                    disc_res = self.run_disconnect_procedure(
                        user_id=user_id,
                        node_number=node_number,
                        target_node="all",
                        show_status_banner=False,
                        show_card_effects=False,
                    )
                    if not disc_res.get("success"):
                        self._emergency_unlink_all(user_id, node_number, "run_disconnect_procedure failed inside guard", foreign)
                else:
                    for fn in foreign:
                        self.run_disconnect_procedure(
                            user_id=user_id,
                            node_number=node_number,
                            target_node=fn,
                            show_status_banner=False,
                            show_card_effects=False,
                        )

                self._invalidate_xnode_cache(user_id, node_number)
                rem_links = self.get_connected_links(user_id, node_number)
                rem_foreign = [
                    str(lk.get("node", "")).strip()
                    for lk in rem_links
                    if str(lk.get("node", "")).strip() and str(lk.get("node", "")).strip() != allowed_clean
                ]
                if rem_foreign:
                    logger.error(f"[ASL-ANTI-BRIDGE] BLOCKED: foreign links {rem_foreign} still active on #{node_number}!")
                    return False
                if not allowed_clean:
                    rem_chan = self.get_iax_channel_state(user_id, node_number, None, "")
                    if rem_chan.get("exists"):
                        logger.error(f"[ASL-ANTI-BRIDGE] BLOCKED: external channel {rem_chan.get('channel')} still active on #{node_number}!")
                        return False
                return True
            finally:
                self._active_proc_count[key] = max(0, self._active_proc_count.get(key, 1) - 1)

    def _get_xnode_output(self, user_id: str, node_number: str, ttl: float = 1.5) -> str:
        key = self._instance_key(user_id, node_number)
        now = time.time()
        cached = self._xnode_cache.get(key)
        if cached and (now - cached[0]) < ttl:
            return cached[1]
        out = self.execute_asterisk_cmd(user_id, node_number, f"rpt xnode {node_number}")
        if out:
            self._xnode_cache[key] = (now, out)
        return out

    def get_instance_status(self, user_id: str, node_number: str) -> Dict[str, Any]:
        key = self._instance_key(user_id, node_number)
        name = self._container_name(key)

        if not self.docker.is_available():
            return {
                "instance_key": key,
                "container_name": name,
                "status": "simulation_or_disabled",
                "running": False,
                "message": "Docker socket unavailable"
            }

        info = self.docker.inspect_container(name)
        if not info:
            return {
                "instance_key": key,
                "container_name": name,
                "status": "offline",
                "running": False
            }

        state = info.get("State", {})
        running = state.get("Running", False)
        status = state.get("Status", "unknown")

        networks = info.get("NetworkSettings", {}).get("Networks", {})
        ip_addr = None
        for n_name, n_info in networks.items():
            if n_info.get("IPAddress"):
                ip_addr = n_info["IPAddress"]
                break

        ports = self.port_pool.allocations.get(key, {})
        return {
            "instance_key": key,
            "container_name": name,
            "status": status,
            "running": running,
            "ip_address": ip_addr,
            "started_at": state.get("StartedAt"),
            "iax_port": ports.get("iax_port"),
            "ami_port": ports.get("ami_port"),
        }

    def start_instance(
        self,
        user_id: str,
        node_number: str,
        node_password: str = "",
        callsign: str = "",
        proxdmr_secret: str = "proxdmr_secret_iax",
        ami_secret: str = "proxdmr_ami_secret",
        allow_incoming: bool = True,
    ) -> Dict[str, Any]:
        key = self._instance_key(user_id, node_number)
        name = self._container_name(key)
        logger.info(f"Starting ASL3 instance {name} for node {node_number} (allow_incoming={allow_incoming})")

        # 1. Выделение портов
        iax_port, ami_port = self.port_pool.allocate(key, docker_client=self.docker)

        # 2. Локальная директория конфигов (внутри контейнера proxdmr или хоста)
        inst_dir = os.path.join(INSTANCES_DIR, key)
        sig_file = os.path.join(inst_dir, "config_signature.txt")
        prev_sig = ""
        if os.path.isfile(sig_file):
            try:
                with open(sig_file, "r", encoding="utf-8") as f:
                    prev_sig = f.read().strip()
            except Exception:
                prev_sig = ""

        new_sig = ASLConfigGenerator.generate_configs(
            target_dir=inst_dir,
            node_number=node_number,
            node_password=node_password,
            callsign=callsign,
            proxdmr_secret=proxdmr_secret,
            ami_secret=ami_secret,
            iax_port=iax_port,
            allow_incoming=allow_incoming,
        )
        try:
            with open(sig_file, "w", encoding="utf-8") as f:
                f.write(new_sig)
        except Exception:
            pass

        # Путь директории на хосте для bind-mount и имя сети
        host_data_dir, network_name = self.docker.resolve_host_environment()
        host_inst_dir = f"{host_data_dir}/asl_instances/{key}"

        if not self.docker.is_available():
            logger.warning(f"Docker unavailable; instance {name} configured in mockup mode")
            return {
                "instance_key": key,
                "container_name": name,
                "status": "mockup_started",
                "running": True,
                "iax_port": iax_port,
                "ami_port": ami_port
            }

        # Ensure image is present or built
        self.docker.ensure_asl_image()
        target_image_id = self.docker.get_image_id(ASL_IMAGE)

        required_dests = {
            "/etc/asterisk/rpt.conf",
            "/etc/asterisk/rpt_http_registrations.conf",
            "/etc/asterisk/iax.conf",
            "/etc/asterisk/extensions.conf",
            "/etc/asterisk/manager.conf",
            "/etc/asterisk/asl_incoming_preempt.sh",
        }

        with self._get_proc_lock(user_id, node_number):
            # 3. Проверка существующего контейнера и актуальности его маунтов / образа
            existing = self.docker.inspect_container(name)
            if existing:
                mounted_dests = {str(m.get("Destination") or "") for m in (existing.get("Mounts") or [])}
                existing_image_id = str(existing.get("Image") or "")
                needs_recreate = (
                    not required_dests.issubset(mounted_dests)
                    or (target_image_id and existing_image_id and existing_image_id != target_image_id)
                )
                if needs_recreate:
                    logger.info(f"Recreating ASL3 container {name} to apply updated ASL3 image / HTTP-reg & AppAuth mounts")
                    self.docker.remove_container(name, force=True)
                    existing = None

            if existing:
                self.docker.update_container_resources(name, nano_cpus=800000000)
                if existing.get("State", {}).get("Running"):
                    sig_changed = (prev_sig != new_sig)
                    if not sig_changed:
                        self.wait_until_ready(user_id, node_number, timeout=4.0)
                        return self.get_instance_status(user_id, node_number)
                    logger.info(f"Container {name} config changed (sig_changed=True). Restarting to apply updated config...")
                    try:
                        restarted = self.docker.restart_container(name, timeout=2)
                        if not restarted:
                            self.docker.stop_container(name, timeout=2)
                            self.docker.start_container(name)
                        logger.info(f"Container {name} restarted successfully")
                        self.wait_until_ready(user_id, node_number, timeout=8.0)
                        return self.get_instance_status(user_id, node_number)
                    except Exception as e:
                        logger.warning(f"Error restarting existing running container {name}: {e}")
                else:
                    logger.info(f"Attempting to start existing stopped container {name}")
                    if self.docker.start_container(name):
                        logger.info(f"Existing container {name} started successfully")
                        self.wait_until_ready(user_id, node_number, timeout=8.0)
                        return self.get_instance_status(user_id, node_number)
                    logger.info(f"Removing stopped container {name} before recreation")
                    self.docker.remove_container(name, force=True)

            # 4. Создание контейнера
            binds = [
                f"{host_inst_dir}/rpt.conf:/etc/asterisk/rpt.conf:ro",
                f"{host_inst_dir}/rpt_http_registrations.conf:/etc/asterisk/rpt_http_registrations.conf:ro",
                f"{host_inst_dir}/iax.conf:/etc/asterisk/iax.conf:ro",
                f"{host_inst_dir}/extensions.conf:/etc/asterisk/extensions.conf:ro",
                f"{host_inst_dir}/manager.conf:/etc/asterisk/manager.conf:ro",
                f"{host_inst_dir}/asl_incoming_preempt.sh:/etc/asterisk/asl_incoming_preempt.sh:ro",
            ]
            port_bindings = {
                "4569/udp": [{"HostPort": str(iax_port)}],
                "5038/tcp": [{"HostPort": str(ami_port)}]
            }

            container_id = self.docker.create_container(
                name=name,
                image=ASL_IMAGE,
                binds=binds,
                port_bindings=port_bindings,
                memory_bytes=134217728,  # 128 MB RAM max
                nano_cpus=800000000,      # 0.8 CPU max
                network_name=network_name
            )

            # 5. Запуск и ожидание инициализации app_rpt
            self.docker.start_container(container_id)
            logger.info(f"Container {name} ({container_id[:12]}) successfully started on UDP:{iax_port}, AMI:{ami_port}")
            self.wait_until_ready(user_id, node_number, timeout=8.0)

            return self.get_instance_status(user_id, node_number)

    def stop_instance(self, user_id: str, node_number: str) -> bool:
        key = self._instance_key(user_id, node_number)
        name = self._container_name(key)
        logger.info(f"Stopping instance {name}")
        if not self.docker.is_available():
            return True
        return self.docker.stop_container(name, timeout=2)

    def restart_instance(self, user_id: str, node_number: str) -> bool:
        key = self._instance_key(user_id, node_number)
        name = self._container_name(key)
        logger.info(f"Restarting instance {name}")
        if not self.docker.is_available():
            return True
        return self.docker.restart_container(name, timeout=2)

    def stop_all_instances(self) -> None:
        """Останавливает все запущенные ASL контейнеры (при выключении/перезагрузке сервера)"""
        if not self.docker.is_available():
            return
        try:
            containers = self.docker.list_containers(all_containers=False)
            for c in containers:
                names = c.get("Names") or []
                for n in names:
                    clean_name = n.lstrip("/")
                    if clean_name.startswith("asl_"):
                        logger.info(f"[ASL] Stopping container {clean_name} on server shutdown")
                        self.docker.stop_container(clean_name, timeout=2)
        except Exception as e:
            logger.warning(f"[ASL] Error stopping all instances: {e}")

    def delete_instance(self, user_id: str, node_number: str) -> bool:
        key = self._instance_key(user_id, node_number)
        name = self._container_name(key)
        logger.info(f"Permanently deleting instance {name} and releasing resources")

        # 1. Остановка и удаление контейнера
        if self.docker.is_available():
            self.docker.remove_container(name, force=True)

        # 2. Удаление директории конфигов
        inst_dir = os.path.join(INSTANCES_DIR, key)
        if os.path.exists(inst_dir):
            shutil.rmtree(inst_dir, ignore_errors=True)

        # 3. Освобождение портов
        self.port_pool.release(key)
        logger.info(f"Instance {name} purged successfully")
        return True

    def execute_asterisk_cmd(self, user_id: str, node_number: str, cmd: str) -> str:
        key = self._instance_key(user_id, node_number)
        name = self._container_name(key)
        if "ilink" in cmd or "hangup" in cmd:
            self._xnode_cache.pop(key, None)
            self._nodes_fallback_cache.pop(key, None)
        if not self.docker.is_available():
            return f"Mock response for cmd '{cmd}' on {name}"
        with self._exec_locks_guard:
            lock = self._exec_locks.get(key)
            if lock is None:
                lock = threading.Lock()
                self._exec_locks[key] = lock
        with lock:
            try:
                return self.docker.exec_command(name, ["asterisk", "-rx", cmd])
            except Exception as e:
                logger.debug(f"execute_asterisk_cmd failed on {name} for '{cmd}': {e}")
                return ""

    def wait_until_ready(self, user_id: str, node_number: str, timeout: float = 8.0) -> bool:
        """Ожидает полной готовности ядра Asterisk и ноды в app_rpt"""
        start = time.time()
        while time.time() - start < timeout:
            res = self.execute_asterisk_cmd(user_id, node_number, f"rpt nodes {node_number}")
            if "CONNECTED NODES" in res:
                logger.info(f"ASL node {node_number} fully initialized in app_rpt in {time.time() - start:.2f}s")
                return True
            time.sleep(0.25)
        logger.warning(f"ASL instance for node {node_number} wait_until_ready timed out after {timeout}s")
        return False

    def lookup_node_ip(self, user_id: str, node_number: str, target_node: str) -> Optional[str]:
        """Определение IP адреса ноды через Asterisk CLI (rpt lookup) или AllStar справочник."""
        target_node = str(target_node).strip()
        if target_node == "1999":
            return "127.0.0.1"
        try:
            out = self.execute_asterisk_cmd(user_id, node_number, f"rpt lookup {target_node}")
            m = re.search(r"@([0-9\.]+)", out)
            if m:
                ip = m.group(1).strip()
                if ip and ip != "0.0.0.0":
                    return ip
        except Exception as e:
            logger.debug(f"rpt lookup error for {target_node}: {e}")

        # Fallback to allstar_dir_mgr
        try:
            from allstar_directory import allstar_dir_mgr
            info = allstar_dir_mgr.get_node_info(target_node)
            if info and info.get("ip"):
                return info["ip"]
        except Exception as e:
            logger.debug(f"allstar_dir_mgr lookup error for {target_node}: {e}")

        return None

    def get_iax_channel_state(self, user_id: str, node_number: str, target_ip: Optional[str], target_node: str) -> Dict[str, Any]:
        """Проверка состояния IAX2 канала для целевого узла или IP через iax2 show channels."""
        target_node = str(target_node).strip()
        target_ip = str(target_ip).strip() if target_ip else ""
        try:
            out = self.execute_asterisk_cmd(user_id, node_number, "iax2 show channels")
            for line in out.splitlines():
                clean_line = re.sub(r'[\x00-\x1f\x7f-\xff]', '', line)
                if "172.18." in clean_line or "IAX2/proxdmr" in clean_line:
                    continue
                match = False
                if target_ip and target_ip in clean_line:
                    match = True
                elif target_node and target_node in clean_line:
                    match = True
                if match:
                    parts = clean_line.split()
                    if parts and "IAX2/" in parts[0]:
                        return {
                            "exists": True,
                            "channel": parts[0],
                            "first_msg": parts[-2] if len(parts) >= 2 else "",
                            "last_msg": parts[-1] if len(parts) >= 1 else ""
                        }
        except Exception as e:
            logger.debug(f"get_iax_channel_state error: {e}")
        return {"exists": False, "channel": "", "first_msg": "", "last_msg": ""}

    def run_disconnect_procedure(
        self,
        user_id: str,
        node_number: str,
        target_node: str = "all",
        show_status_banner: bool = True,
        show_card_effects: bool = True,
        step_cb: Optional[Callable[[Dict[str, Any]], None]] = None
    ) -> Dict[str, Any]:
        key = self._instance_key(user_id, node_number)
        with self._get_proc_lock(user_id, node_number):
            self._active_proc_count[key] = self._active_proc_count.get(key, 0) + 1
            try:
                return self._run_disconnect_procedure_impl(
                    user_id=user_id,
                    node_number=node_number,
                    target_node=target_node,
                    show_status_banner=show_status_banner,
                    show_card_effects=show_card_effects,
                    step_cb=step_cb,
                )
            finally:
                self._active_proc_count[key] = max(0, self._active_proc_count.get(key, 1) - 1)

    def _run_disconnect_procedure_impl(
        self,
        user_id: str,
        node_number: str,
        target_node: str = "all",
        show_status_banner: bool = True,
        show_card_effects: bool = True,
        step_cb: Optional[Callable[[Dict[str, Any]], None]] = None
    ) -> Dict[str, Any]:
        """
        Изолированная процедура отключения AllStarLink с контролем через app_rpt и chan_iax2.
        Возвращает: {"success": bool, "had_links": bool, "node": str}
        """
        self._invalidate_xnode_cache(user_id, node_number)
        target_node = str(target_node or "").strip()
        is_all = target_node in ("all", "*73", "*76", "0", "")
        current_links = self.get_connected_links(user_id, node_number)
        prev_node = current_links[0]["node"] if current_links else ""
        disc_node_str = target_node if not is_all else (prev_node or "all")

        # Если сброс 'all' и активных линков уже нет:
        if is_all and not current_links:
            chan_check = self.get_iax_channel_state(user_id, node_number, None, "")
            if not chan_check.get("exists"):
                try:
                    self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 6")
                except Exception:
                    pass
                logger.info(f"[ASL-PROC] run_disconnect_procedure (all): already 0 links on {node_number}")
                return {"success": True, "had_links": False, "node": ""}

        # Уведомление о начале процедуры
        code_init = "disc_init" if (disc_node_str and disc_node_str != "all") else "disc_all_init"
        if step_cb:
            try:
                step_cb({
                    "proc": "disconnect",
                    "state": "progress",
                    "tone": "neutral",
                    "code": code_init,
                    "node": disc_node_str,
                    "show_status_banner": show_status_banner,
                    "show_card_effects": show_card_effects
                })
            except Exception as e:
                logger.warning(f"[ASL-PROC] step_cb init error: {e}")

        # Отправляем команды отключения в Asterisk
        logger.info(f"[ASL-PROC] Starting disconnect procedure on {node_number} (target={disc_node_str})")
        if is_all:
            try:
                self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 6")
                self.execute_asterisk_cmd(user_id, node_number, f"rpt fun {node_number} *76")
                for lk in current_links:
                    n = lk.get("node")
                    if n:
                        self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 1 {n}")
                        self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 11 {n}")
            except Exception as ex:
                logger.warning(f"[ASL-PROC] Error sending disconnect all commands: {ex}")
        else:
            try:
                self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 1 {target_node}")
                self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 11 {target_node}")
            except Exception as ex:
                logger.warning(f"[ASL-PROC] Error sending disconnect command for {target_node}: {ex}")

        # Цикл верификации разрыва (до 2.5 сек, шаг 0.10 сек)
        t0 = time.time()
        closing_sent = False
        while time.time() - t0 < 2.5:
            time.sleep(0.10)
            chk_links = self.get_connected_links(user_id, node_number)
            still_connected = bool(chk_links) if is_all else any(str(lk.get("node")) == str(target_node) for lk in chk_links)

            elapsed = time.time() - t0
            if elapsed > 0.6 and (still_connected or not is_all):
                try:
                    chan_out = self.execute_asterisk_cmd(user_id, node_number, "iax2 show channels")
                    for line in chan_out.splitlines():
                        if "172.18." in line or "IAX2/proxdmr" in line:
                            continue
                        if (is_all and "IAX2/" in line) or (not is_all and target_node in line):
                            parts = line.split()
                            if parts and parts[0].startswith("IAX2/"):
                                if not closing_sent and step_cb:
                                    closing_sent = True
                                    try:
                                        step_cb({
                                            "proc": "disconnect",
                                            "state": "progress",
                                            "tone": "neutral",
                                            "code": "disc_closing",
                                            "node": disc_node_str,
                                            "show_status_banner": show_status_banner,
                                            "show_card_effects": show_card_effects
                                        })
                                    except Exception:
                                        pass
                                logger.info(f"[ASL-PROC] Force hanging up closing channel {parts[0]}")
                                self.execute_asterisk_cmd(user_id, node_number, f"channel request hangup {parts[0]}")
                except Exception as ex:
                    logger.debug(f"[ASL-PROC] Hangup loop error: {ex}")

            if not still_connected:
                if is_all:
                    try:
                        c_out = self.execute_asterisk_cmd(user_id, node_number, "iax2 show channels")
                        has_ext = any(p.startswith("IAX2/") and "172.18." not in l and "proxdmr" not in l for l in c_out.splitlines() for p in [l.split()[0]] if l.split())
                        if has_ext and elapsed < 1.4:
                            continue
                    except Exception:
                        pass

                code_ok = "disc_all_ok" if (is_all and (disc_node_str == "all" or not disc_node_str)) else "disc_ok"
                logger.info(f"[ASL-PROC] Disconnect SUCCESS on {node_number} in {elapsed:.2f}s (node={disc_node_str})")
                if step_cb:
                    try:
                        step_cb({
                            "proc": "disconnect",
                            "state": "done",
                            "tone": "positive",
                            "code": code_ok,
                            "node": disc_node_str,
                            "show_status_banner": show_status_banner,
                            "show_card_effects": show_card_effects
                        })
                    except Exception as e:
                        logger.warning(f"[ASL-PROC] step_cb done error: {e}")
                return {"success": True, "had_links": True, "node": disc_node_str}

        logger.warning(f"[ASL-PROC] Disconnect TIMEOUT on {node_number} after 2.5s (node={disc_node_str})")
        if step_cb:
            try:
                step_cb({
                    "proc": "disconnect",
                    "state": "failed",
                    "tone": "negative",
                    "code": "disc_timeout",
                    "node": disc_node_str,
                    "show_status_banner": show_status_banner,
                    "show_card_effects": show_card_effects
                })
            except Exception:
                pass
        return {"success": False, "had_links": True, "node": disc_node_str}

    def run_connect_procedure(
        self,
        user_id: str,
        node_number: str,
        target_node: str,
        mode: str = "*2",
        show_status_banner: bool = True,
        show_card_effects: bool = True,
        step_cb: Optional[Callable[[Dict[str, Any]], None]] = None
    ) -> Dict[str, Any]:
        key = self._instance_key(user_id, node_number)
        with self._get_proc_lock(user_id, node_number):
            self._active_proc_count[key] = self._active_proc_count.get(key, 0) + 1
            try:
                return self._run_connect_procedure_impl(
                    user_id=user_id,
                    node_number=node_number,
                    target_node=target_node,
                    mode=mode,
                    show_status_banner=show_status_banner,
                    show_card_effects=show_card_effects,
                    step_cb=step_cb,
                )
            finally:
                self._active_proc_count[key] = max(0, self._active_proc_count.get(key, 1) - 1)

    def _run_connect_procedure_impl(
        self,
        user_id: str,
        node_number: str,
        target_node: str,
        mode: str = "*2",
        show_status_banner: bool = True,
        show_card_effects: bool = True,
        step_cb: Optional[Callable[[Dict[str, Any]], None]] = None
    ) -> Dict[str, Any]:
        """
        Изолированная процедура подключения к AllStarLink узлу с глубокой верификацией IAX2/app_rpt
        и обязательным Anti-Bridging Guard (максимум 1 удалённая нода).
        Возвращает: {"success": bool, "node": str, "mode": str, "ip": str, "links": list, "reason": str}
        """
        target_node = str(target_node).strip()
        ilink_type = "3" if (target_node in ("1999", "9999") or mode in ("perm", "*3", "transceive")) else "2"
        mode_label = "*3" if ilink_type == "3" else "*2"

        # 0. Жёсткий Anti-Bridging pre-flight: перед любым вызовом ilink удалённых линков быть не должно
        if not self.enforce_single_link_guard(user_id, node_number, allowed_node=""):
            logger.error(f"[ASL-ANTI-BRIDGE] Aborting connect to #{target_node}: active link refused to disconnect")
            if step_cb:
                try:
                    step_cb({
                        "proc": "connect",
                        "state": "failed",
                        "tone": "negative",
                        "code": "conn_rejected",
                        "node": target_node,
                        "mode": mode_label,
                        "show_status_banner": show_status_banner,
                        "show_card_effects": show_card_effects
                    })
                except Exception:
                    pass
            return {"success": False, "reason": "bridge_guard_blocked", "node": target_node, "mode": mode_label}

        # 1. DNS Поиск
        if step_cb:
            try:
                step_cb({
                    "proc": "connect",
                    "state": "progress",
                    "tone": "neutral",
                    "code": "conn_dns",
                    "node": target_node,
                    "mode": mode_label,
                    "show_status_banner": show_status_banner,
                    "show_card_effects": show_card_effects
                })
            except Exception as e:
                logger.warning(f"[ASL-PROC] step_cb dns error: {e}")

        ip = self.lookup_node_ip(user_id, node_number, target_node)
        if not ip:
            logger.warning(f"[ASL-PROC] DNS lookup failed for node {target_node}")
            if step_cb:
                try:
                    step_cb({
                        "proc": "connect",
                        "state": "failed",
                        "tone": "negative",
                        "code": "conn_dns_fail",
                        "node": target_node,
                        "mode": mode_label,
                        "show_status_banner": show_status_banner,
                        "show_card_effects": show_card_effects
                    })
                except Exception:
                    pass
            return {"success": False, "reason": "dns_fail", "node": target_node, "mode": mode_label}

        # Повторная проверка чистоты перед самой отправкой rpt cmd ilink
        if not self.enforce_single_link_guard(user_id, node_number, allowed_node=""):
            logger.error(f"[ASL-ANTI-BRIDGE] Aborting connect to #{target_node} right before ilink {ilink_type}")
            if step_cb:
                try:
                    step_cb({
                        "proc": "connect",
                        "state": "failed",
                        "tone": "negative",
                        "code": "conn_rejected",
                        "node": target_node,
                        "mode": mode_label,
                        "show_status_banner": show_status_banner,
                        "show_card_effects": show_card_effects
                    })
                except Exception:
                    pass
            return {"success": False, "reason": "bridge_guard_blocked", "node": target_node, "mode": mode_label}

        # 2. Вызов IAX2
        logger.info(f"[ASL-PROC] Calling node {target_node} at {ip} (ilink {ilink_type})")
        if step_cb:
            try:
                step_cb({
                    "proc": "connect",
                    "state": "progress",
                    "tone": "neutral",
                    "code": "conn_calling",
                    "node": target_node,
                    "mode": mode_label,
                    "ip": ip,
                    "show_status_banner": show_status_banner,
                    "show_card_effects": show_card_effects
                })
            except Exception as e:
                logger.warning(f"[ASL-PROC] step_cb calling error: {e}")

        self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink {ilink_type} {target_node}")

        # 3. Цикл контроля рукопожатия и допуска app_rpt (до 6.5 сек, шаг 0.12 сек)
        t0 = time.time()
        saw_channel = False
        saw_token = False
        saw_accept_or_connecting = False
        established_since = None
        first_chan_seen_time = None

        while time.time() - t0 < 6.5:
            poll_interval = 0.04 if (time.time() - t0 < 1.5) else 0.12
            time.sleep(poll_interval)
            self._invalidate_xnode_cache(user_id, node_number)
            links = self.get_connected_links(user_id, node_number)
            foreign_links = [lk for lk in links if str(lk.get("node", "")).strip() != target_node]
            if foreign_links:
                self._emergency_unlink_all(
                    user_id,
                    node_number,
                    reason=f"Foreign node(s) {[l.get('node') for l in foreign_links]} detected during connect to #{target_node}",
                    linked_nodes=[str(l.get("node")) for l in links if l.get("node")],
                )
                if step_cb:
                    try:
                        step_cb({
                            "proc": "connect",
                            "state": "failed",
                            "tone": "negative",
                            "code": "conn_rejected",
                            "node": target_node,
                            "mode": mode_label,
                            "ip": ip,
                            "show_status_banner": show_status_banner,
                            "show_card_effects": show_card_effects
                        })
                    except Exception:
                        pass
                return {"success": False, "reason": "bridge_guard_aborted", "node": target_node, "mode": mode_label}
            iax = self.get_iax_channel_state(user_id, node_number, ip, target_node)
            matching_link = next((lk for lk in links if str(lk.get("node")) == target_node), None)

            if matching_link:
                if matching_link.get("connecting"):
                    saw_accept_or_connecting = True
                    if not saw_token and step_cb:
                        saw_token = True
                        try:
                            step_cb({
                                "proc": "connect",
                                "state": "progress",
                                "tone": "neutral",
                                "code": "conn_verifying",
                                "node": target_node,
                                "mode": mode_label,
                                "ip": ip,
                                "show_status_banner": show_status_banner,
                                "show_card_effects": show_card_effects
                            })
                        except Exception:
                            pass
                else:
                    saw_accept_or_connecting = True
                    if established_since is None:
                        established_since = time.time()
                        if step_cb:
                            try:
                                step_cb({
                                    "proc": "connect",
                                    "state": "progress",
                                    "tone": "neutral",
                                    "code": "conn_verifying",
                                    "node": target_node,
                                    "mode": mode_label,
                                    "ip": ip,
                                    "show_status_banner": show_status_banner,
                                    "show_card_effects": show_card_effects
                                })
                            except Exception:
                                pass

                    # Окно контрольной стабилизации 650 мс
                    if time.time() - established_since >= 0.65:
                        self._invalidate_xnode_cache(user_id, node_number)
                        curr_links = self.get_connected_links(user_id, node_number)
                        if len(curr_links) > 1:
                            self._emergency_unlink_all(
                                user_id,
                                node_number,
                                reason=f"Multiple direct links {[l.get('node') for l in curr_links]} detected on connect confirmation",
                                linked_nodes=[str(l.get("node")) for l in curr_links if l.get("node")],
                            )
                            return {"success": False, "reason": "bridge_guard_aborted", "node": target_node, "mode": mode_label}
                        curr_match = next((lk for lk in curr_links if str(lk.get("node")) == target_node), None)
                        if curr_match and not curr_match.get("connecting") and len(curr_links) == 1:
                            logger.info(f"[ASL-PROC] Connect SUCCESS to #{target_node} ({mode_label}) in {time.time() - t0:.2f}s")
                            if step_cb:
                                try:
                                    step_cb({
                                        "proc": "connect",
                                        "state": "done",
                                        "tone": "positive",
                                        "code": "conn_ok",
                                        "node": target_node,
                                        "mode": mode_label,
                                        "ip": ip,
                                        "show_status_banner": show_status_banner,
                                        "show_card_effects": show_card_effects
                                    })
                                except Exception:
                                    pass
                            return {
                                "success": True,
                                "node": target_node,
                                "mode": mode_label,
                                "ip": ip,
                                "links": curr_links
                            }

            else:
                if established_since is not None:
                    logger.warning(f"[ASL-PROC] Node #{target_node} dropped immediately after establish (access denied / HANGUP)")
                    self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 6")
                    if step_cb:
                        try:
                            step_cb({
                                "proc": "connect",
                                "state": "failed",
                                "tone": "negative",
                                "code": "conn_rejected",
                                "node": target_node,
                                "mode": mode_label,
                                "ip": ip,
                                "show_status_banner": show_status_banner,
                                "show_card_effects": show_card_effects
                            })
                        except Exception:
                            pass
                    return {"success": False, "reason": "rejected", "node": target_node, "mode": mode_label}

                if iax.get("exists"):
                    saw_channel = True
                    if first_chan_seen_time is None:
                        first_chan_seen_time = time.time()
                    last_msg = str(iax.get("last_msg", ""))
                    if ("CTOKEN" in last_msg or "NEW" in last_msg) and not saw_token:
                        saw_token = True
                        if step_cb:
                            try:
                                step_cb({
                                    "proc": "connect",
                                    "state": "progress",
                                    "tone": "neutral",
                                    "code": "conn_token",
                                    "node": target_node,
                                    "mode": mode_label,
                                    "ip": ip,
                                    "show_status_banner": show_status_banner,
                                    "show_card_effects": show_card_effects
                                })
                            except Exception:
                                pass
                    elif "ACCEPT" in last_msg:
                        saw_accept_or_connecting = True
                        if step_cb:
                            try:
                                step_cb({
                                    "proc": "connect",
                                    "state": "progress",
                                    "tone": "neutral",
                                    "code": "conn_verifying",
                                    "node": target_node,
                                    "mode": mode_label,
                                    "ip": ip,
                                    "show_status_banner": show_status_banner,
                                    "show_card_effects": show_card_effects
                                })
                            except Exception:
                                pass
                else:
                    if saw_accept_or_connecting or saw_channel:
                        time.sleep(0.12)
                        recheck_links = self.get_connected_links(user_id, node_number)
                        if not any(str(lk.get("node")) == target_node for lk in recheck_links):
                            logger.warning(f"[ASL-PROC] Remote rejected connection for #{target_node} (channel closed by peer)")
                            self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 6")
                            if step_cb:
                                try:
                                    step_cb({
                                        "proc": "connect",
                                        "state": "failed",
                                        "tone": "negative",
                                        "code": "conn_rejected",
                                        "node": target_node,
                                        "mode": mode_label,
                                        "ip": ip,
                                        "show_status_banner": show_status_banner,
                                        "show_card_effects": show_card_effects
                                    })
                                except Exception:
                                    pass
                            return {"success": False, "reason": "rejected", "node": target_node, "mode": mode_label}

        logger.warning(f"[ASL-PROC] Connect timed out for #{target_node} after 6.5s")
        self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 1 {target_node}")
        self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 11 {target_node}")
        self.execute_asterisk_cmd(user_id, node_number, f"rpt cmd {node_number} ilink 6")
        self.execute_asterisk_cmd(user_id, node_number, f"rpt fun {node_number} *76")
        try:
            chan_out = self.execute_asterisk_cmd(user_id, node_number, "iax2 show channels")
            for line in (chan_out or "").splitlines():
                if "172.18." in line or "IAX2/proxdmr" in line or "proxdmr" in line:
                    continue
                parts = line.split()
                if parts and parts[0].startswith("IAX2/"):
                    self.execute_asterisk_cmd(user_id, node_number, f"channel request hangup {parts[0]}")
        except Exception:
            pass
        self._invalidate_xnode_cache(user_id, node_number)
        code_fail = "conn_rejected" if saw_accept_or_connecting else "conn_timeout"
        if step_cb:
            try:
                step_cb({
                    "proc": "connect",
                    "state": "failed",
                    "tone": "negative",
                    "code": code_fail,
                    "node": target_node,
                    "mode": mode_label,
                    "ip": ip,
                    "show_status_banner": show_status_banner,
                    "show_card_effects": show_card_effects
                })
            except Exception:
                pass
        return {"success": False, "reason": "rejected" if saw_accept_or_connecting else "timeout", "node": target_node, "mode": mode_label}

    def connect_node(self, user_id: str, node_number: str, target_node: str, mode: str = "perm", add_mode: bool = False) -> str:
        """Подключение к целевой ноде Всемирной сети."""
        res = self.run_connect_procedure(user_id, node_number, target_node, mode, show_status_banner=False, show_card_effects=False)
        return "Connected" if res.get("success") else f"Failed: {res.get('reason')}"

    def disconnect_node(self, user_id: str, node_number: str, target_node: str) -> str:
        """Отключение от целевой ноды."""
        res = self.run_disconnect_procedure(user_id, node_number, target_node, show_status_banner=False, show_card_effects=False)
        return "Disconnected" if res.get("success") else "Failed"

    def get_connected_links(self, user_id: str, node_number: str) -> List[Dict[str, Any]]:
        """
        Парсинг списка активных линков с детализацией (*2 Monitor vs *3 Transceive)
        из CLI Asterisk (rpt xnode / rpt lstats).
        Возвращает: [{"node": "41522", "mode": "*2", "direction": "OUT", "flag": "🇬🇧", "clients": 1}, ...]
        """
        links = []
        try:
            output = self._get_xnode_output(user_id, node_number, ttl=0.35)
            alinks_line = ""
            live_peer_nodes: set = set()
            local_bridge_peers: set = set()
            external_callsign_peers: set = set()
            has_peer_rows = False
            own_clean = str(node_number or "").strip()
            for raw_line in (output or "").splitlines():
                line = raw_line.strip()
                if not line:
                    continue
                if line.startswith("RPT_ALINKS="):
                    alinks_line = line.split("=", 1)[1].strip()
                elif ("ESTABLISHED" in line or "CONNECTING" in line) and not line.startswith("Peer"):
                    p_parts = line.split()
                    if not p_parts:
                        continue
                    p_id = p_parts[0].strip()
                    p_ip = p_parts[1].strip() if len(p_parts) >= 2 else ""
                    if not p_id.isdigit() and (p_ip.startswith("127.") or p_ip.startswith("172.")):
                        local_bridge_peers.add(p_id.upper())
                        continue
                    has_peer_rows = True
                    if p_id.isdigit() and p_id != own_clean:
                        live_peer_nodes.add(p_id)
                    elif not p_id.isdigit():
                        external_callsign_peers.add(p_id.upper())

            if alinks_line:
                # Пример: 3,51010RU,2143RU,<CALLSIGN>TU
                parts = alinks_line.split(",")
                for token in parts[1:]:
                    token = token.strip()
                    if not token:
                        continue
                    if any(p in token.upper() for p in ("LOCAL", "PROXDMR", "WEB", "PSEUDO", "N0CALL")):
                        continue

                    import re
                    m = re.match(r"^(\d+)([TRCtrc])?([UKDukd])?$", token)
                    if m:
                        node_clean = m.group(1)
                        mode_char = (m.group(2) or "R").upper()
                        keyed_char = (m.group(3) or "U").upper()
                        is_connecting = (mode_char == "C")
                        mode_flag = "*3" if mode_char == "T" else "*2"
                        is_keyed = (keyed_char == "K")
                        direction = "IN" if keyed_char == "D" else "OUT"

                        if node_clean != own_clean:
                            # В ASL3 переменная канала RPT_ALINKS не обновляется при тихом таймауте CONNECTING-линка,
                            # оставляя фантом вида 45417CU. Если узла уже нет в живой таблице пиров rpt xnode — игнорируем.
                            if (is_connecting or has_peer_rows) and node_clean not in live_peer_nodes:
                                continue
                            from allstar_directory import allstar_dir_mgr as allstar_dir
                            info = allstar_dir.get_node_info(node_clean)
                            flag = info.get("flag") or "🌐"
                            links.append({
                                "node": node_clean,
                                "mode": mode_flag,
                                "direction": direction,
                                "flag": flag,
                                "callsign": info.get("callsign") or "",
                                "name": info.get("name") or "",
                                "city": info.get("city") or "",
                                "frequency": info.get("frequency") or "",
                                "ctcss": info.get("ctcss") or "",
                                "lat": info.get("lat"),
                                "lon": info.get("lon"),
                                "clients": 1,
                                "keyed": is_keyed,
                                "connecting": is_connecting,
                                "status": "connecting" if is_connecting else "established"
                            })
                        continue

                    m_cs = re.match(r"^([A-Z0-9]{3,12})([TRCtrc])([UKDukd])$", token.upper())
                    if m_cs:
                        cs_clean = m_cs.group(1)
                        if cs_clean in local_bridge_peers or (external_callsign_peers and cs_clean not in external_callsign_peers):
                            continue
                        if not external_callsign_peers and has_peer_rows:
                            continue
                        mode_char = m_cs.group(2)
                        keyed_char = m_cs.group(3)
                        from allstar_directory import detect_country_flag
                        _, flag = detect_country_flag(cs_clean, "", cs_clean)
                        links.append({
                            "node": cs_clean,
                            "callsign": cs_clean,
                            "name": f"{cs_clean} (AppAuth)",
                            "mode": "*3" if mode_char == "T" else "*2",
                            "direction": "IN",
                            "flag": flag or "📱",
                            "clients": 1,
                            "keyed": (keyed_char == "K"),
                            "connecting": (mode_char == "C"),
                            "status": "connecting" if mode_char == "C" else "established"
                        })

            if not links:
                lstats_output = self.execute_asterisk_cmd(user_id, node_number, f"rpt lstats {node_number}")
                for line in lstats_output.splitlines():
                    line = line.strip()
                    if "ESTABLISHED" in line:
                        parts = line.split()
                        if parts and parts[0].isdigit() and parts[0] != str(node_number):
                            node_clean = parts[0]
                            direction = parts[3] if len(parts) > 3 else "OUT"
                            from allstar_directory import detect_country_flag
                            country, flag = detect_country_flag("", "", node_clean)
                            links.append({
                                "node": node_clean,
                                "mode": "*2",
                                "direction": direction,
                                "flag": flag or "🌐",
                                "clients": 1
                            })
        except Exception as e:
            logger.warning(f"Error parsing connected links for node {node_number}: {e}")

        unique = []
        seen = set()
        for l in links:
            if l["node"] not in seen:
                seen.add(l["node"])
                unique.append(l)
        key = self._instance_key(user_id, node_number)
        if len(unique) > 1 and self._active_proc_count.get(key, 0) == 0 and key not in self._emergency_unlinking:
            self._emergency_unlink_all(
                user_id,
                node_number,
                reason=f"Passive watchdog detected {len(unique)} simultaneous direct links ({[x['node'] for x in unique]})",
                linked_nodes=[x["node"] for x in unique],
            )
            return []
        return unique

    def get_hub_topology(self, user_id: str, node_number: str) -> Dict[str, Any]:
        """
        Парсит полную топологию подключенного узла/хаба из `rpt xnode <node_number>`:
        - прямые линки (RPT_ALINKS + таблица времени соединения и IP),
        - полный список всех узлов в сети хаба (RPT_LINKS),
        - обогащает каждый узел метаданными из allstar_dir_mgr (callsign, name, city, flag).
        """
        import re
        links: List[Dict[str, Any]] = []
        hub_nodes: List[Dict[str, Any]] = []
        keyed_nodes: List[str] = []
        uptime_map: Dict[str, Dict[str, str]] = {}
        direct_map: Dict[str, Dict[str, Any]] = {}
        own_clean = str(node_number or "").strip()

        try:
            from allstar_directory import allstar_dir_mgr as allstar_dir
            output = self._get_xnode_output(user_id, own_clean, ttl=1.5)
            alinks_line = ""
            links_line = ""

            has_peer_rows = False
            local_bridge_peers: set = set()
            external_callsign_peers: Dict[str, Dict[str, str]] = {}
            for raw_line in (output or "").splitlines():
                line = raw_line.strip()
                if not line:
                    continue
                if line.startswith("RPT_ALINKS="):
                    alinks_line = line.split("=", 1)[1].strip()
                elif line.startswith("RPT_LINKS="):
                    links_line = line.split("=", 1)[1].strip()
                elif ("ESTABLISHED" in line or "CONNECTING" in line) and not line.startswith("Peer"):
                    parts = line.split()
                    if not parts:
                        continue
                    p_id = parts[0].strip()
                    p_ip = parts[1].strip() if len(parts) >= 2 and parts[1] != "(null)" else ""
                    if not p_id.isdigit() and (p_ip.startswith("127.") or p_ip.startswith("172.")):
                        local_bridge_peers.add(p_id.upper())
                        continue
                    has_peer_rows = True
                    if len(parts) >= 5 and p_id.isdigit() and p_id != own_clean:
                        uptime_map[p_id] = {
                            "ip": p_ip,
                            "direction": parts[-3] if len(parts) >= 6 else "OUT",
                            "uptime": parts[-2],
                            "state": parts[-1],
                        }
                    elif len(parts) >= 5 and not p_id.isdigit():
                        external_callsign_peers[p_id.upper()] = {
                            "ip": p_ip,
                            "uptime": parts[-2],
                            "state": parts[-1],
                        }

            if alinks_line:
                parts = alinks_line.split(",")
                for token in parts[1:]:
                    token = token.strip()
                    if not token:
                        continue
                    if any(p in token.upper() for p in ("LOCAL", "PROXDMR", "WEB", "PSEUDO", "N0CALL")):
                        continue
                    m = re.match(r"^(\d+)([TRCtrc])?([UKDukd])?$", token)
                    if m:
                        node_clean = m.group(1)
                        if node_clean == own_clean:
                            continue
                        mode_char = (m.group(2) or "R").upper()
                        keyed_char = (m.group(3) or "U").upper()
                        is_connecting = (mode_char == "C")
                        if (is_connecting or has_peer_rows) and node_clean not in uptime_map:
                            continue
                        mode_flag = "*3" if mode_char == "T" else "*2"
                        is_keyed = (keyed_char == "K")
                        up_meta = uptime_map.get(node_clean, {})
                        direction = up_meta.get("direction") or ("IN" if keyed_char == "D" else "OUT")
                        uptime_str = up_meta.get("uptime", "")
                        peer_ip = up_meta.get("ip", "")

                        info = allstar_dir.get_node_info(node_clean) or {}
                        item = {
                            "node": node_clean,
                            "mode": mode_flag,
                            "link_type": "TRX" if mode_char == "T" else ("CON" if is_connecting else "MON"),
                            "direction": direction,
                            "uptime": uptime_str,
                            "ip": peer_ip,
                            "flag": info.get("flag") or "🌐",
                            "callsign": info.get("callsign") or "",
                            "name": info.get("name") or "",
                            "location": info.get("location") or "",
                            "city": info.get("city") or "",
                            "country": info.get("country") or "",
                            "frequency": info.get("frequency") or "",
                            "ctcss": info.get("ctcss") or "",
                            "lat": info.get("lat"),
                            "lon": info.get("lon"),
                            "clients": 1,
                            "keyed": is_keyed,
                            "connecting": is_connecting,
                            "is_hub": True,
                            "status": "connecting" if is_connecting else "established",
                        }
                        links.append(item)
                        direct_map[node_clean] = item
                        if is_keyed and node_clean not in keyed_nodes:
                            keyed_nodes.append(node_clean)
                        continue

                    m_cs = re.match(r"^([A-Z0-9]{3,12})([TRCtrc])([UKDukd])$", token.upper())
                    if m_cs:
                        cs_clean = m_cs.group(1)
                        if cs_clean in local_bridge_peers or (external_callsign_peers and cs_clean not in external_callsign_peers):
                            continue
                        if not external_callsign_peers and has_peer_rows:
                            continue
                        cs_meta = external_callsign_peers.get(cs_clean, {})
                        mode_char = m_cs.group(2)
                        keyed_char = m_cs.group(3)
                        is_keyed = (keyed_char == "K")
                        from allstar_directory import detect_country_flag
                        det_country, det_flag = detect_country_flag(cs_clean, "", cs_clean)
                        item = {
                            "node": cs_clean,
                            "mode": "*3" if mode_char == "T" else "*2",
                            "link_type": "TRX" if mode_char == "T" else "MON",
                            "direction": "IN",
                            "uptime": cs_meta.get("uptime", ""),
                            "ip": cs_meta.get("ip", ""),
                            "flag": det_flag or "📱",
                            "callsign": cs_clean,
                            "name": f"{cs_clean} (AppAuth)",
                            "location": "Incoming AppAuth",
                            "city": "",
                            "country": det_country,
                            "frequency": "",
                            "ctcss": "",
                            "lat": None,
                            "lon": None,
                            "clients": 1,
                            "keyed": is_keyed,
                            "connecting": (mode_char == "C"),
                            "is_hub": False,
                            "status": "connecting" if mode_char == "C" else "established",
                        }
                        links.append(item)
                        direct_map[cs_clean] = item
                        if is_keyed and cs_clean not in keyed_nodes:
                            keyed_nodes.append(cs_clean)

            seen_hub: set = set()
            raw_tokens: List[str] = []
            if links_line:
                parts = links_line.split(",")
                raw_tokens.extend(parts[1:])

            # Fallback: if RPT_LINKS in rpt xnode had <= 1 token while linked, also query `rpt nodes <own_clean>` (cached 3.0s)
            if len(raw_tokens) <= 1 and links:
                try:
                    inst_k = self._instance_key(user_id, own_clean)
                    now_fb = time.time()
                    cached_fb = self._nodes_fallback_cache.get(inst_k)
                    if cached_fb and (now_fb - cached_fb[0]) < 3.0:
                        nodes_out = cached_fb[1]
                    else:
                        nodes_out = self.execute_asterisk_cmd(user_id, own_clean, f"rpt nodes {own_clean}")
                        if nodes_out:
                            self._nodes_fallback_cache[inst_k] = (now_fb, nodes_out)
                    for nline in (nodes_out or "").splitlines():
                        nline_s = nline.strip()
                        if not nline_s or "CONNECTED NODES" in nline_s.upper() or nline_s.startswith("*"):
                            continue
                        for ntok in nline_s.split(","):
                            ntok_s = ntok.strip()
                            if ntok_s:
                                raw_tokens.append(ntok_s)
                except Exception:
                    pass

            for token in raw_tokens:
                token = token.strip()
                if not token:
                    continue
                if any(p in token.upper() for p in ("LOCAL", "WEB", "PSEUDO", "N0CALL")):
                    continue
                m1 = re.match(r"^([TRCtrcKkuU]+)?(\d+)([TRCtrcKkuU]+)?$", token)
                if not m1:
                    continue
                prefix_flags = (m1.group(1) or "").upper()
                node_clean = m1.group(2)
                suffix_flags = (m1.group(3) or "").upper()
                if node_clean == own_clean or node_clean in seen_hub:
                    continue
                seen_hub.add(node_clean)

                all_flags = prefix_flags + suffix_flags
                is_keyed = ("K" in all_flags) or bool(direct_map.get(node_clean, {}).get("keyed"))
                is_connecting = ("C" in all_flags) or bool(direct_map.get(node_clean, {}).get("connecting"))
                is_trx = ("T" in all_flags) or (direct_map.get(node_clean, {}).get("mode") == "*3")

                if is_keyed and node_clean not in keyed_nodes:
                    keyed_nodes.append(node_clean)

                d_item = direct_map.get(node_clean)
                if d_item:
                    hub_entry = dict(d_item)
                    hub_entry["keyed"] = is_keyed
                    hub_entry["is_hub"] = True
                    hub_nodes.append(hub_entry)
                else:
                    info = allstar_dir.get_node_info(node_clean) or {}
                    up_meta = uptime_map.get(node_clean, {})
                    hub_nodes.append({
                        "node": node_clean,
                        "mode": "*3" if is_trx else "*2",
                        "link_type": "TRX" if is_trx else ("CON" if is_connecting else "MON"),
                        "direction": up_meta.get("direction", "HUB"),
                        "uptime": up_meta.get("uptime", ""),
                        "ip": up_meta.get("ip", ""),
                        "flag": info.get("flag") or "🌐",
                        "callsign": info.get("callsign") or "",
                        "name": info.get("name") or "",
                        "location": info.get("location") or "",
                        "city": info.get("city") or "",
                        "country": info.get("country") or "",
                        "frequency": info.get("frequency") or "",
                        "ctcss": info.get("ctcss") or "",
                        "lat": info.get("lat"),
                        "lon": info.get("lon"),
                        "keyed": is_keyed,
                        "connecting": is_connecting,
                        "is_hub": False,
                        "status": "connecting" if is_connecting else "established",
                    })

            for lk in links:
                n_str = lk["node"]
                if n_str not in seen_hub:
                    seen_hub.add(n_str)
                    hub_nodes.append(dict(lk))

        except Exception as e:
            logger.warning(f"Error parsing hub topology for node {node_number}: {e}")

        unique_links = []
        seen_l = set()
        for l in links:
            if l["node"] not in seen_l:
                seen_l.add(l["node"])
                unique_links.append(l)

        inst_key = self._instance_key(user_id, own_clean)
        if len(unique_links) > 1 and self._active_proc_count.get(inst_key, 0) == 0 and inst_key not in self._emergency_unlinking:
            self._emergency_unlink_all(
                user_id,
                own_clean,
                reason=f"Topology watchdog detected {len(unique_links)} simultaneous direct links ({[x['node'] for x in unique_links]})",
                linked_nodes=[x["node"] for x in unique_links],
            )
            unique_links = []
            hub_nodes = []
            keyed_nodes = []
        primary_hub_node = unique_links[0]["node"] if unique_links else ""
        if primary_hub_node:
            if len(hub_nodes) > 1:
                self._last_full_hub_nodes[inst_key] = (primary_hub_node, time.time(), [dict(x) for x in hub_nodes])
            else:
                cached_full = self._last_full_hub_nodes.get(inst_key)
                if cached_full and cached_full[0] == primary_hub_node and len(cached_full[2]) > 1:
                    restored: List[Dict[str, Any]] = []
                    keyed_set = set(keyed_nodes)
                    for c_item in cached_full[2]:
                        c_copy = dict(c_item)
                        c_copy["keyed"] = (c_copy.get("node") in keyed_set)
                        restored.append(c_copy)
                    hub_nodes = restored
        else:
            self._last_full_hub_nodes.pop(inst_key, None)

        hub_info = unique_links[0] if unique_links else None
        return {
            "links": unique_links,
            "hub_nodes": hub_nodes,
            "hub_info": hub_info,
            "keyed_nodes": keyed_nodes,
        }

    def get_connected_nodes(self, user_id: str, node_number: str) -> List[str]:
        """Парсинг списка подключенных узлов через get_connected_links"""
        try:
            links = self.get_connected_links(user_id, node_number)
            if links:
                return [l["node"] for l in links if not l.get("connecting")]

            # Запасной парсинг через rpt nodes
            connected = []
            output = self.execute_asterisk_cmd(user_id, node_number, f"rpt nodes {node_number}")
            for line in output.splitlines():
                line = line.strip()
                if line.startswith("*") or not line:
                    continue
                for item in line.replace(",", " ").split():
                    clean = item.strip().lstrip("TMCDtmcd")
                    if clean.isdigit() and clean != str(node_number):
                        connected.append(clean)
            return list(dict.fromkeys(connected))
        except Exception as e:
            logger.warning(f"Error getting connected nodes for node {node_number}: {e}")
            return []




    def get_node_netstats(self, user_id: str, node_number: str) -> Dict[str, Dict[str, Any]]:
        """
        Parses live network latency (RTT), jitter, packet loss from Asterisk CLI
        via `rpt lstats` (mapping nodes to peer IPs) and `iax2 show netstats` (measuring IAX2 UDP telemetry).
        Returns a dictionary indexed by both node number and peer IP.
        """
        key = self._instance_key(user_id, node_number)
        now = time.time()
        cached = self._netstats_cache.get(key)
        if cached and (now - cached[0]) < 5.0:
            return cached[1]

        res: Dict[str, Dict[str, Any]] = {}
        try:
            # 1. Map connected nodes to their remote IPs
            lstats_out = self.execute_asterisk_cmd(user_id, node_number, f"rpt lstats {node_number}")
            ip_to_node = {}
            node_to_ip = {}
            for line in lstats_out.splitlines():
                parts = line.split()
                if len(parts) >= 2 and parts[0].isdigit() and parts[1] != "(none)":
                    n = parts[0]
                    ip = parts[1]
                    ip_to_node[ip] = n
                    node_to_ip[n] = ip

            # 2. Extract RTT, jitter, loss from iax2 show netstats
            netstats_out = self.execute_asterisk_cmd(user_id, node_number, "iax2 show netstats")
            for line in netstats_out.splitlines():
                m = re.search(r"IAX2/([0-9\.]+)(?::\d+)?[^\s]*\s+(\d+)\s+([-\d]+)\s+([-\d]+)\s+([-\d]+)\s+([-\d]+)", line)
                if m:
                    ip = m.group(1)
                    raw_rtt = int(m.group(2))
                    raw_jit = int(m.group(3))
                    raw_loss_pct = int(m.group(6))

                    rtt = raw_rtt if (0 < raw_rtt < 3000) else None
                    jitter = raw_jit if raw_jit >= 0 else 0
                    loss_pct = float(raw_loss_pct) if raw_loss_pct >= 0 else 0.0

                    node = ip_to_node.get(ip)
                    entry = {
                        "node": node,
                        "ip": ip,
                        "rtt": rtt,
                        "jitter": jitter,
                        "loss_pct": loss_pct
                    }
                    if node:
                        res[node] = entry
                        self._last_known_node_stats[node] = entry
                    res[ip] = entry
                    self._last_known_node_stats[ip] = entry

            # 3. For any connected nodes that didn't have measured IAX traffic yet, link their IP
            for n, ip in node_to_ip.items():
                if n not in res:
                    entry = {
                        "node": n,
                        "ip": ip,
                        "rtt": None,
                        "jitter": 0,
                        "loss_pct": 0.0
                    }
                    res[n] = entry
                    if ip not in res:
                        res[ip] = entry

            self._netstats_cache[key] = (now, res)
        except Exception as e:
            logger.debug(f"[ASL] get_node_netstats error: {e}")

        return res


# Глобальный экземпляр менеджера контейнеров
asl_container_mgr = ASLContainerManager()
