<!-- lang:en -->
## Changelog

### AllStarLink
- Updated own ASL3 node mode.
- Added a new operating mode without a virtual node.
- Fixed operational collisions and improved remote node interaction algorithms.
- Switched the AllmonDB source to HTTPS and added periodic updates.
- Added optional repeater metrics (frequency, CTCSS/DCS tone, distance in km from your QTH) to the top VFO status/marquee bar when connected.

### Audio Path
- Updated the mbelib-neo vocoder 2.6.11 -> 2.6.15 (DVSI phase, pitch, and start-of-frame vocoding fixes; migrated built-in FFT to pffft-neo with accelerated soft ECC).
- Clean Live TTS bus, DSP/AGC calibration, and settings preview mode.
- Routed live TTS to a dedicated audio bus and slotted panning channels, bypassing the narrowband RX EQ and AutoPad - TTS volume and tone now stay consistent across all modes.
- Added unified server-side active speech loudness normalization for all TTS engines (Piper, Silero, Supertonic 3, Groq, Gemini) and auxiliary announcements.
- When RX AGC is disabled, the client AudioWorklet, JS player, and server-side AGC now operate as a linear bypass.
- Added an explicit soft limiter toggle.
- Expanded the TX DSP microphone gain range to -15..+15 dB.
- Implemented new change-saving logic across Audio RX / Audio TX / AMBE+2.
- Consolidated 72-bit AMBE+2 frame decoding in Parrot into a single method with proper boundary sample stitching.
- RX DSP profiles now switch only when unmuted hotspots are playing; fixed AGC flag synchronization between the quick toggle button and the active preset.

### Transcription, Translation, and AI
- Gemini / Groq API key "carousel" to better stretch free-tier limits, connected to all speech synthesis and model-listing endpoints.
- Separated error-based key quarantine by operation type so a temporary limit on one task does not block the key for other tasks.
- Increased the key rotation attempt limit (from 12 to 50) and expanded the list of recognized network timeouts.
- Replaced the local translation model Qwen2.5 1.5B with the higher-quality, compact Qwen3-1.7B (Q4_K_M).
- Updated Piper TTS 1.8.0 -> 1.9.2.

### UI, Equalizer Controls, and Module Architecture
- Precision EQ slider controls. Added mouse-wheel adjustment for the 10-band RX EQ and 3-band TX EQ bands (including fine steps while holding `Shift`).
- Redesigned the header CPU/RAM load widget (unified semi-transparent backdrop, larger font, adapted for light and dark themes).
- Fixed the layout of the API key management popover (width, non-wrapping buttons, compact spacing on desktop and mobile screens).

### Telegram Alerts and False System Alarm Protection
- Added a UTC/Loc time format option in Telegram Alerts settings.
- Protected MemGuard against false positives and adjusted response timings when running heavy models.

### System
- Updated cryptography 51.0.1, bcrypt 5.1.0, fastapi 0.168.1, uvicorn 0.57.0, unicode-rbnf 2.5.2.

<details>
<summary>Other languages (RU / UK / DE / ES / FR / IT / NL)</summary>

<!-- lang:ru -->
## Список изменений

### AllStarLink
- Обновлён режим работы собственной ноды ASL3.
- Добавлен новый режим работы без виртуальной ноды.
- Исправлены коллизии в работе и улучшены алгоритмы взаимодействия с удалёнными узлами.
- Источник AllmonDB переведён на HTTPS и добавлено периодическое обновление базы.
- Добавлены опциональные параметры репитера (частота, тон CTCSS/DCS, расстояние в км от вашего QTH) в верхнюю статусную/бегущую строку VFO при подключении.

### Аудиотракт
- Обновлён вокодер mbelib-neo 2.6.11 -> 2.6.15 (исправления фазы DVSI, питча и вокодинга начала кадра; встроенный FFT переведён на pffft-neo с ускорением soft ECC).
- Чистая шина Live TTS, калибровка DSP/AGC и режим предпрослушивания настроек.
- Живой TTS выведен в выделенную аудиошину и слотовые каналы панорамирования в обход узкополосного RX EQ и AutoPad — громкость и тембр TTS теперь стабильны во всех режимах.
- Добавлена единая серверная нормализация громкости активной речи для всех движков TTS (Piper, Silero, Supertonic 3, Groq, Gemini) и служебных объявлений.
- При выключенном RX AGC клиентский AudioWorklet, JS-плеер и серверный AGC теперь работают как линейный обход (bypass).
- Добавлен отдельный переключатель мягкого лимитера (soft limiter).
- Расширен диапазон усиления микрофона в TX DSP до -15..+15 дБ.
- Внедрена новая логика сохранения изменений в разделах Audio RX / Audio TX / AMBE+2.
- Декодирование 72-битных кадров AMBE+2 в Parrot объединено в единый метод с корректной стыковкой граничных отсчётов.
- Профили RX DSP теперь переключаются только при воспроизведении не замьюченных хотспотов; исправлена синхронизация флага AGC между кнопкой быстрого переключения и активным пресетом.

### Транскрибация, перевод и ИИ
- Карусель API-ключей Gemini / Groq для более эффективного использования бесплатных лимитов подключена ко всем эндпоинтам синтеза речи и получения списка моделей.
- Карантин ключей по ошибкам разделён по типам операций, чтобы временный лимит на одной задаче не блокировал ключ для остальных.
- Увеличен лимит попыток ротации ключей (с 12 до 50) и расширен список распознаваемых сетевых таймаутов.
- Локальная модель перевода Qwen2.5 1.5B заменена на более качественную и компактную Qwen3-1.7B (Q4_K_M).
- Обновлён Piper TTS 1.8.0 -> 1.9.2.

### Интерфейс, управление эквалайзером и архитектура модулей
- Точное управление ползунками эквалайзера: добавлена регулировка колесом мыши для 10-полосного RX EQ и 3-полосного TX EQ (включая точный шаг при удержании `Shift`).
- Переработан виджет нагрузки CPU/RAM в шапке (единая полупрозрачная подложка, увеличенный шрифт, адаптация под светлую и тёмную темы).
- Исправлена вёрстка всплывающего окна управления API-ключами (ширина, кнопки без переноса строк, компактные отступы на ПК и мобильных экранах).

### Уведомления Telegram и защита от ложных системных тревог
- Добавлен выбор формата времени UTC/Loc в настройках Telegram-уведомлений.
- Защита MemGuard от ложных срабатываний и корректировка таймингов отклика при работе с тяжёлыми моделями.

### Система
- Обновлены cryptography 51.0.1, bcrypt 5.1.0, fastapi 0.168.1, uvicorn 0.57.0, unicode-rbnf 2.5.2.

<!-- lang:uk -->
## Список змін

### AllStarLink
- Оновлено режим роботи власної ноди ASL3.
- Додано новий режим роботи без віртуальної ноди.
- Виправлено колізії в роботі та покращено алгоритми взаємодії з віддаленими вузлами.
- Джерело AllmonDB переведено на HTTPS і додано періодичне оновлення бази.
- Додано опціональні параметри репітера (частота, тон CTCSS/DCS, відстань у км від вашого QTH) у верхній статусний/біжучий рядок VFO під час підключення.

### Аудіотракт
- Оновлено вокодер mbelib-neo 2.6.11 -> 2.6.15 (виправлення фази DVSI, пітчу та вокодингу початку кадру; вбудований FFT переведено на pffft-neo з прискоренням soft ECC).
- Чиста шина Live TTS, калібрування DSP/AGC та режим попереднього перегляду налаштувань.
- Живий TTS виведено в окрему аудіошину та слотові канали панорамування в обхід вузькосмугового RX EQ і AutoPad — гучність і тембр TTS тепер стабільні в усіх режимах.
- Додано єдину серверну нормалізацію гучності активного мовлення для всіх рушіїв TTS (Piper, Silero, Supertonic 3, Groq, Gemini) та службових оголошень.
- Коли RX AGC вимкнено, клієнтський AudioWorklet, JS-плеєр і серверний AGC працюють як лінійний обхід (bypass).
- Додано окремий перемикач м'якого лімітера (soft limiter).
- Розширено діапазон підсилення мікрофона в TX DSP до -15..+15 дБ.
- Впроваджено нову логіку збереження змін у розділах Audio RX / Audio TX / AMBE+2.
- Декодування 72-бітних кадрів AMBE+2 у Parrot об'єднано в єдиний метод із коректним стикуванням граничних відліків.
- Профілі RX DSP тепер перемикаються лише під час відтворення незам'ючених хотспотів; виправлено синхронізацію прапорця AGC між кнопкою швидкого перемикання та активним пресетом.

### Транскрибація, переклад та ШІ
- Карусель API-ключів Gemini / Groq для кращого використання безкоштовних лімітів підключена до всіх ендпоїнтів синтезу мовлення та отримання списку моделей.
- Карантин ключів за помилками розділено за типом операції, щоб тимчасовий ліміт в одному завданні не блокував ключ для інших.
- Збільшено ліміт спроб ротації ключів (з 12 до 50) та розширено перелік розпізнаваних мережевих таймаутів.
- Локальну модель перекладу Qwen2.5 1.5B замінено на якіснішу та компактну Qwen3-1.7B (Q4_K_M).
- Оновлено Piper TTS 1.8.0 -> 1.9.2.

### Інтерфейс, керування еквалайзером та архітектура модулів
- Точне керування повзунками еквалайзера: додано регулювання колесом миші для 10-смугового RX EQ та 3-смугового TX EQ (включно з точним кроком при утриманні `Shift`).
- Перероблено віджет навантаження CPU/RAM у заголовку (єдина напівпрозора підкладка, більший шрифт, адаптація під світлу й темну теми).
- Виправлено верстку спливного вікна керування API-ключами (ширина, кнопки без перенесення рядків, компактні відступи на ПК і мобільних екранах).

### Сповіщення Telegram та захист від хибних системних тривог
- Додано вибір формату часу UTC/Loc у налаштуваннях Telegram-сповіщень.
- Захист MemGuard від хибних спрацьовувань та коригування таймінгів відгуку під час роботи важких моделей.

### Система
- Оновлено cryptography 51.0.1, bcrypt 5.1.0, fastapi 0.168.1, uvicorn 0.57.0, unicode-rbnf 2.5.2.

<!-- lang:de -->
## Änderungsprotokoll

### AllStarLink
- Modus für eigenen ASL3-Node aktualisiert.
- Neuen Betriebsmodus ohne virtuellen Node hinzugefügt.
- Betriebskollisionen behoben und Algorithmen für die Interaktion mit entfernten Nodes verbessert.
- AllmonDB-Quelle auf HTTPS umgestellt und periodische Aktualisierungen hinzugefügt.
- Optionale Repeater-Metriken (Frequenz, CTCSS/DCS-Ton, Entfernung in km von Ihrem QTH) in der oberen VFO-Status-/Laufzeile bei aktiver Verbindung hinzugefügt.

### Audiopfad
- mbelib-neo Vocoder 2.6.11 -> 2.6.15 aktualisiert (Korrekturen für DVSI-Phase, Pitch und Frame-Start-Vocoding; integrierte FFT auf pffft-neo mit beschleunigtem Soft-ECC migriert).
- Sauberer Live-TTS-Bus, DSP/AGC-Kalibrierung und Einstellungs-Vorschaumodus.
- Live-TTS auf einen dedizierten Audiobus und Slot-Panning-Kanäle umgeleitet, unter Umgehung von schmalbandigem RX EQ und AutoPad – TTS-Lautstärke und Klang bleiben nun in allen Modi konstant.
- Einheitliche serverseitige Lautheitsnormalisierung aktiver Sprache für alle TTS-Engines (Piper, Silero, Supertonic 3, Groq, Gemini) und Hilfsansagen hinzugefügt.
- Bei deaktivierter RX AGC arbeiten Client-AudioWorklet, JS-Player und serverseitige AGC nun als linearer Bypass.
- Expliziten Schalter für den Soft-Limiter hinzugefügt.
- TX-DSP-Mikrofonverstärkungsbereich auf -15..+15 dB erweitert.
- Neue Speicherlogik für Änderungen in Audio RX / Audio TX / AMBE+2 implementiert.
- 72-Bit-AMBE+2-Frame-Dekodierung in Parrot in einer einzigen Methode mit sauberer Grenzsample-Zusammenführung vereinheitlicht.
- RX-DSP-Profile wechseln nun nur noch bei der Wiedergabe nicht stummgeschalteter Hotspots; AGC-Flag-Synchronisierung zwischen Schnellschalter und aktivem Preset behoben.

### Transkription, Übersetzung und KI
- Gemini-/Groq-API-Key-„Karussell“ zur besseren Ausnutzung von Free-Tier-Limits an alle Sprachsynthese- und Modelllisten-Endpunkte angebunden.
- Fehlerbasierte Schlüssel-Quarantäne nach Vorgangstyp getrennt, sodass ein temporäres Limit bei einer Aufgabe den Schlüssel nicht für andere Aufgaben blockiert.
- Limit für Schlüsselrotationsversuche erhöht (von 12 auf 50) und Liste erkannter Netzwerk-Timeouts erweitert.
- Lokales Übersetzungsmodell Qwen2.5 1.5B durch das hochwertigere, kompakte Qwen3-1.7B (Q4_K_M) ersetzt.
- Piper TTS 1.8.0 -> 1.9.2 aktualisiert.

### UI, Equalizer-Steuerung und Modularchitektur
- Präzise EQ-Schieberegler-Steuerung: Mausrad-Verstellung für den 10-Band-RX-EQ und den 3-Band-TX-EQ hinzugefügt (inklusive Feinschritten bei gedrückter `Shift`-Taste).
- CPU/RAM-Auslastungs-Widget in der Kopfzeile neu gestaltet (einheitlicher halbtransparenter Hintergrund, größere Schrift, angepasst für helle und dunkle Themes).
- Layout des Popovers zur API-Key-Verwaltung korrigiert (Breite, nicht umbrechende Schaltflächen, kompakte Abstände auf Desktop- und Mobilgeräten).

### Telegram-Benachrichtigungen und Schutz vor System-Fehlalarmen
- Option für UTC/Loc-Zeitformat in den Telegram-Benachrichtigungseinstellungen hinzugefügt.
- MemGuard gegen Fehlalarme abgesichert und Reaktionszeiten beim Betrieb schwerer Modelle angepasst.

### System
- cryptography 51.0.1, bcrypt 5.1.0, fastapi 0.168.1, uvicorn 0.57.0, unicode-rbnf 2.5.2 aktualisiert.

<!-- lang:es -->
## Registro de cambios

### AllStarLink
- Modo de nodo ASL3 propio actualizado.
- Añadido un nuevo modo de funcionamiento sin nodo virtual.
- Corregidas colisiones operativas y mejorados los algoritmos de interacción con nodos remotos.
- Fuente AllmonDB cambiada a HTTPS con actualizaciones periódicas.
- Añadidas métricas opcionales del repetidor (frecuencia, tono CTCSS/DCS, distancia en km desde su QTH) en la barra superior de estado/marquesina VFO al conectarse.

### Ruta de audio
- Actualizado el vocoder mbelib-neo 2.6.11 -> 2.6.15 (correcciones de fase DVSI, tono y vocoding de inicio de trama; FFT integrada migrada a pffft-neo con soft ECC acelerado).
- Bus limpio de Live TTS, calibración DSP/AGC y modo de vista previa de ajustes.
- Enrutado el TTS en vivo a un bus de audio dedicado y canales de panoramización por slot, omitiendo el RX EQ de banda estrecha y AutoPad; el volumen y el tono del TTS ahora se mantienen consistentes en todos los modos.
- Añadida normalización unificada de sonoridad de voz activa en el servidor para todos los motores TTS (Piper, Silero, Supertonic 3, Groq, Gemini) y anuncios auxiliares.
- Cuando RX AGC está desactivado, el AudioWorklet del cliente, el reproductor JS y el AGC del servidor ahora operan como un bypass lineal.
- Añadido un interruptor explícito para el limitador suave (soft limiter).
- Ampliado el rango de ganancia de micrófono TX DSP a -15..+15 dB.
- Implementada nueva lógica de guardado de cambios en Audio RX / Audio TX / AMBE+2.
- Consolidada la decodificación de tramas AMBE+2 de 72 bits en Parrot en un único método con unión correcta de muestras de borde.
- Los perfiles RX DSP ahora cambian solo cuando se reproducen hotspots sin silenciar; corregida la sincronización del indicador AGC entre el botón rápido y el preajuste activo.

### Transcripción, traducción e IA
- Carrusel de claves API de Gemini / Groq para aprovechar mejor los límites gratuitos, conectado a todos los endpoints de síntesis de voz y listado de modelos.
- Separada la cuarentena de claves por errores según el tipo de operación, para que un límite temporal en una tarea no bloquee la clave para otras tareas.
- Aumentado el límite de intentos de rotación de claves (de 12 a 50) y ampliada la lista de tiempos de espera de red reconocidos.
- Reemplazado el modelo de traducción local Qwen2.5 1.5B por el más compacto y de mayor calidad Qwen3-1.7B (Q4_K_M).
- Actualizado Piper TTS 1.8.0 -> 1.9.2.

### Interfaz, controles de ecualizador y arquitectura de módulos
- Controles de precisión en los deslizadores del EQ: añadido ajuste con la rueda del ratón para el RX EQ de 10 bandas y el TX EQ de 3 bandas (incluyendo pasos finos manteniendo pulsada `Shift`).
- Rediseñado el widget de carga CPU/RAM en la cabecera (fondo semitransparente unificado, fuente más grande, adaptado a temas claro y oscuro).
- Corregida la maquetación del popover de gestión de claves API (ancho, botones sin salto de línea, espaciado compacto en escritorio y móvil).

### Alertas de Telegram y protección contra falsas alarmas del sistema
- Añadida opción de formato de hora UTC/Loc en la configuración de alertas de Telegram.
- Protegido MemGuard frente a falsos positivos y ajustados los tiempos de respuesta al ejecutar modelos pesados.

### Sistema
- Actualizados cryptography 51.0.1, bcrypt 5.1.0, fastapi 0.168.1, uvicorn 0.57.0, unicode-rbnf 2.5.2.

<!-- lang:fr -->
## Journal des modifications

### AllStarLink
- Mode nœud ASL3 propre mis à jour.
- Ajout d'un nouveau mode de fonctionnement sans nœud virtuel.
- Correction des collisions de fonctionnement et amélioration des algorithmes d'interaction avec les nœuds distants.
- Source AllmonDB basculée vers HTTPS avec mises à jour périodiques.
- Ajout de métriques optionnelles du relais (fréquence, tonalité CTCSS/DCS, distance en km depuis votre QTH) dans la barre d'état/défilante VFO supérieure lors de la connexion.

### Chaîne audio
- Mise à jour du vocodeur mbelib-neo 2.6.11 -> 2.6.15 (corrections de phase DVSI, de hauteur et de vocodage de début de trame ; migration de la FFT intégrée vers pffft-neo avec soft ECC accéléré).
- Bus Live TTS dédié, calibration DSP/AGC et mode aperçu des paramètres.
- Routage du Live TTS vers un bus audio dédié et des canaux de panoramique par slot, contournant l'égaliseur RX bande étroite et AutoPad : le volume et le timbre du TTS restent désormais cohérents dans tous les modes.
- Ajout d'une normalisation unifiée de la sonie vocale active côté serveur pour tous les moteurs TTS (Piper, Silero, Supertonic 3, Groq, Gemini) et les annonces auxiliaires.
- Lorsque le RX AGC est désactivé, l'AudioWorklet client, le lecteur JS et l'AGC serveur fonctionnent désormais en bypass linéaire.
- Ajout d'un commutateur explicite de limiteur doux (soft limiter).
- Extension de la plage de gain micro TX DSP à -15..+15 dB.
- Nouvelle logique d'enregistrement des modifications dans Audio RX / Audio TX / AMBE+2.
- Regroupement du décodage des trames AMBE+2 72 bits dans Parrot en une seule méthode avec raccordement propre des échantillons de bord.
- Les profils RX DSP ne basculent désormais que lorsque des hotspots non coupés sont en lecture ; correction de la synchronisation de l'indicateur AGC entre le bouton rapide et le préréglage actif.

### Transcription, traduction et IA
- Carrousel de clés API Gemini / Groq pour mieux exploiter les quotas gratuits, connecté à tous les points d'accès de synthèse vocale et de liste des modèles.
- Séparation de la quarantaine des clés sur erreur par type d'opération afin qu'une limite temporaire sur une tâche ne bloque pas la clé pour les autres tâches.
- Augmentation de la limite de tentatives de rotation des clés (de 12 à 50) et extension de la liste des délais d'attente réseau reconnus.
- Remplacement du modèle de traduction local Qwen2.5 1.5B par Qwen3-1.7B (Q4_K_M), plus compact et plus précis.
- Mise à jour de Piper TTS 1.8.0 -> 1.9.2.

### Interface, commandes d'égaliseur et architecture des modules
- Commandes précises des curseurs EQ : ajout du réglage à la molette pour le RX EQ 10 bandes et le TX EQ 3 bandes (y compris pas fins en maintenant `Shift`).
- Refonte du widget de charge CPU/RAM dans l'en-tête (fond semi-transparent unifié, police agrandie, adapté aux thèmes clair et sombre).
- Correction de la mise en page du popover de gestion des clés API (largeur, boutons sans retour à la ligne, espacement compact sur ordinateur et mobile).

### Alertes Telegram et protection contre les fausses alarmes système
- Ajout d'une option de format d'heure UTC/Loc dans les paramètres d'alertes Telegram.
- Protection de MemGuard contre les faux positifs et ajustement des délais de réaction lors de l'exécution de modèles lourds.

### Système
- Mises à jour de cryptography 51.0.1, bcrypt 5.1.0, fastapi 0.168.1, uvicorn 0.57.0, unicode-rbnf 2.5.2.

<!-- lang:it -->
## Registro delle modifiche

### AllStarLink
- Aggiornata la modalità nodo ASL3 proprio.
- Aggiunta una nuova modalità operativa senza nodo virtuale.
- Corrette le collisioni operative e migliorati gli algoritmi di interazione con i nodi remoti.
- Sorgente AllmonDB passata a HTTPS con aggiornamenti periodici.
- Aggiunte metriche opzionali del ripetitore (frequenza, tono CTCSS/DCS, distanza in km dal proprio QTH) nella barra superiore di stato/scorrimento VFO quando connessi.

### Percorso audio
- Aggiornato il vocoder mbelib-neo 2.6.11 -> 2.6.15 (correzioni di fase DVSI, pitch e vocoding di inizio frame; FFT integrata migrata a pffft-neo con soft ECC accelerato).
- Bus Live TTS pulito, calibrazione DSP/AGC e modalità anteprima impostazioni.
- Live TTS instradato su un bus audio dedicato e canali di panning per slot, bypassando RX EQ a banda stretta e AutoPad: volume e timbro del TTS rimangono ora coerenti in tutte le modalità.
- Aggiunta normalizzazione unificata lato server del volume del parlato attivo per tutti i motori TTS (Piper, Silero, Supertonic 3, Groq, Gemini) e gli annunci ausiliari.
- Quando RX AGC è disattivato, l'AudioWorklet client, il player JS e l'AGC lato server operano ora come bypass lineare.
- Aggiunto un interruttore esplicito per il soft limiter.
- Esteso l'intervallo di guadagno microfono TX DSP a -15..+15 dB.
- Implementata la nuova logica di salvataggio delle modifiche in Audio RX / Audio TX / AMBE+2.
- Consolidata la decodifica dei frame AMBE+2 a 72 bit in Parrot in un unico metodo con corretta giunzione dei campioni di bordo.
- I profili RX DSP ora commutano solo quando sono in riproduzione hotspot non silenziati; corretta la sincronizzazione del flag AGC tra il pulsante rapido e il preset attivo.

### Trascrizione, traduzione e IA
- Carosello delle chiavi API Gemini / Groq per sfruttare meglio i limiti gratuiti, collegato a tutti gli endpoint di sintesi vocale ed elenco modelli.
- Separata la quarantena delle chiavi per errore in base al tipo di operazione, così un limite temporaneo su un'attività non blocca la chiave per le altre.
- Aumentato il limite di tentativi di rotazione delle chiavi (da 12 a 50) ed esteso l'elenco dei timeout di rete riconosciuti.
- Sostituito il modello di traduzione locale Qwen2.5 1.5B con il più compatto e preciso Qwen3-1.7B (Q4_K_M).
- Aggiornato Piper TTS 1.8.0 -> 1.9.2.

### Interfaccia, controlli equalizzatore e architettura dei moduli
- Controlli di precisione per gli slider EQ: aggiunta la regolazione con rotellina del mouse per RX EQ a 10 bande e TX EQ a 3 bande (inclusi passi fini tenendo premuto `Shift`).
- Ridisegnato il widget di carico CPU/RAM nell'intestazione (sfondo semitrasparente unificato, font più grande, adattato ai temi chiaro e scuro).
- Corretto il layout del popover di gestione delle chiavi API (larghezza, pulsanti senza a capo, spaziatura compatta su desktop e mobile).

### Avvisi Telegram e protezione da falsi allarmi di sistema
- Aggiunta l'opzione formato orario UTC/Loc nelle impostazioni degli avvisi Telegram.
- Protetto MemGuard dai falsi positivi e calibrati i tempi di risposta con modelli pesanti.

### Sistema
- Aggiornati cryptography 51.0.1, bcrypt 5.1.0, fastapi 0.168.1, uvicorn 0.57.0, unicode-rbnf 2.5.2.

<!-- lang:nl -->
## Wijzigingslogboek

### AllStarLink
- Modus voor eigen ASL3-node bijgewerkt.
- Nieuwe werkmodus zonder virtuele node toegevoegd.
- Operationele botsingen verholpen en algoritmen voor interactie met externe nodes verbeterd.
- AllmonDB-bron omgezet naar HTTPS met periodieke updates.
- Optionele repeatergegevens (frequentie, CTCSS/DCS-toon, afstand in km vanaf uw QTH) toegevoegd aan de bovenste VFO-status-/lichtkrantbalk bij verbinding.

### Audiopad
- mbelib-neo vocoder bijgewerkt 2.6.11 -> 2.6.15 (fixes voor DVSI-fase, pitch en framestart-vocoding; ingebouwde FFT gemigreerd naar pffft-neo met versnelde soft ECC).
- Schone Live TTS-bus, DSP/AGC-kalibratie en voorbeeldmodus voor instellingen.
- Live TTS gerouteerd naar een eigen audiobus en slot-panningkanalen, langs de smalbandige RX EQ en AutoPad — TTS-volume en klank blijven nu consistent in alle modi.
- Geünificeerde server-side luidheidsnormalisatie voor actieve spraak toegevoegd voor alle TTS-engines (Piper, Silero, Supertonic 3, Groq, Gemini) en hulpaankondigingen.
- Wanneer RX AGC is uitgeschakeld, werken de client AudioWorklet, JS-speler en server-side AGC nu als een lineaire bypass.
- Expliciete schakelaar voor de soft limiter toegevoegd.
- Bereik voor TX DSP-microfoonversterking uitgebreid naar -15..+15 dB.
- Nieuwe opslaglogica voor wijzigingen geïmplementeerd in Audio RX / Audio TX / AMBE+2.
- 72-bit AMBE+2-framedecodering in Parrot samengevoegd tot een enkele methode met correcte aansluiting van grensmonsters.
- RX DSP-profielen schakelen nu alleen wanneer niet-gedempte hotspots afspelen; synchronisatie van de AGC-vlag tussen de snelknop en de actieve preset hersteld.

### Transcriptie, vertaling en AI
- Gemini / Groq API-sleutelcarrousel om gratis limieten beter te benutten, gekoppeld aan alle eindpunten voor spraaksynthese en modellijsten.
- Foutgebaseerde sleutelquarantaine gescheiden per bewerkingstype, zodat een tijdelijke limiet op een taak de sleutel niet blokkeert voor andere taken.
- Limiet voor sleutelrotatiepogingen verhoogd (van 12 naar 50) en lijst met herkende netwerktime-outs uitgebreid.
- Lokaal vertaalmodel Qwen2.5 1.5B vervangen door het compactere en nauwkeurigere Qwen3-1.7B (Q4_K_M).
- Piper TTS bijgewerkt 1.8.0 -> 1.9.2.

### UI, equalizerbediening en module-architectuur
- Precisiebediening voor EQ-schuifregelaars: muiswielaanpassing toegevoegd voor de 10-bands RX EQ en 3-bands TX EQ (inclusief fijne stappen met `Shift` ingedrukt).
- CPU/RAM-belastingswidget in de koptekst opnieuw ontworpen (uniforme semitransparante achtergrond, groter lettertype, aangepast voor lichte en donkere thema's).
- Lay-out van de popover voor API-sleutelbeheer gecorrigeerd (breedte, knoppen zonder regelafbreking, compacte afstand op desktop en mobiel).

### Telegram-meldingen en bescherming tegen valse systeemalarmen
- Optie voor UTC/Loc-tijdformaat toegevoegd in de Telegram-meldingsinstellingen.
- MemGuard beschermd tegen valse meldingen en reactietijden aangepast bij gebruik van zware modellen.

### Systeem
- cryptography 51.0.1, bcrypt 5.1.0, fastapi 0.168.1, uvicorn 0.57.0, unicode-rbnf 2.5.2 bijgewerkt.

</details>
