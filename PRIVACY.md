# Privacy Policy — Web to Layers

**Last updated: 22 December 2026**

Web to Layers is a Chrome extension, a Figma plugin and a skill for AI agents that
turn a web page into editable Figma layers.

## The short version

Web to Layers has no servers. It does not collect, transmit, sell, or share any of
your data with anyone, including its author. The extension and the plugin work
inside your browser and inside Figma, on your own machine. The skill can place a
capture in your own Figma account, and only when you ask for it.

There is no analytics, no telemetry, no crash reporting, no advertising, and no
user account.

## What the extension touches, and why

| What | Why |
|---|---|
| The content of the page you capture, and of the frames inside it | This is the whole point: Web to Layers reads the rendered DOM and computed styles of the page and converts them into a design description. Pages often render part of themselves inside an `<iframe>`, so the capture code runs in those frames too. It only reads a page when you click **Capture page** / **Pick element**, or press the keyboard shortcut. |
| Images referenced by that page | To place them in the design, the images have to be downloaded and embedded in the capture. They are fetched from wherever the page already loads them from. |
| Local browser storage | Your last capture and your capture preferences are kept in `chrome.storage.local` so the popup can still show them after you close it. This never leaves your browser. You can delete the capture with **Delete this capture** in the popup, and everything by removing the extension. |
| Downloads | Only when you press **Save as a file**, to write the `.h2f.json` capture file where you choose. |

## Passwords and card details

What is typed in password fields is replaced with dots. So are one-time codes,
card numbers, security codes and expiry dates when the page marks those
fields with the standard `autocomplete` values. A field the page does not mark
cannot be recognised, for example a password that you chose to show.

Sign-in codes, tokens and signatures that can be recognised in web addresses are
removed from the capture, and the address of the page is kept without its query.
A capture can include text that is on the page but not visible. Check a capture
before you share it.

## How your data is used

The content of the pages you capture is used only to create the capture you
asked for. The extension processes and stores it on your own computer. It is not sent to
the author or to anyone else, it is not sold, and it is not used for
advertising, for credit decisions or for any other purpose. No person reads it.
The use of this information complies with the Chrome Web Store User Data Policy,
including the Limited Use requirements.

## Permissions

- **`activeTab` and `scripting`** — needed to run the capture code in the tab you
  are on, and only after you invoke the extension.
- **`storage`** — to remember your last capture and your settings locally.
- **`downloads`** — to save a capture as a `.h2f.json` file when you ask for it.
- **`clipboardWrite`** — a capture goes to your clipboard as soon as it is done,
  which is how it gets to Figma. The extension only ever writes; it cannot read
  your clipboard, and it does not ask for the permission that would let it.
- **`unlimitedStorage`** — a capture of a page with embedded images runs to
  tens of megabytes, past the default cap on extension storage. Without this,
  remembering your last capture fails on exactly the pages you most want to
  capture. It still only ever stores that one capture and your settings, on your
  own disk.
- **`debugger`** — only used when you ask for more than one viewport width or
  for a forced light/dark theme. Those two things cannot be faked from the page:
  media queries answer to the real viewport, and `prefers-color-scheme` is
  decided by your operating system. Chrome's debugging protocol is the only way
  to set either, so the extension attaches to the tab you are capturing, sets
  the width or the colour scheme, and detaches when the capture ends — which is
  why Chrome shows a "debugging this browser" bar while it runs. It is never
  used to read network traffic, cookies or storage, and never on a tab you did
  not just ask to capture. Leave *Widths and themes* on its defaults and it is
  never used at all.
- **`<all_urls>` (host permissions)** — Web to Layers is meant to work on any page you
  choose to capture, so it cannot name the sites in advance. This permission is
  also what lets the extension download the page's images without being blocked
  by CORS. It is never used to read pages in the background: nothing runs until
  you invoke the extension on a specific tab.

## Where captures go

A capture made with the extension stays on your computer. There is no automatic transfer of any kind:
you move it to Figma yourself, either by copying the JSON and pasting it into
the plugin, or by saving the `.h2f.json` file and dragging it into the plugin
window. Nothing is sent anywhere in between.

## The skill for AI agents

The skill runs inside the agent you already use, such as Claude Code or Codex. It
opens the page in a clean browser, without your accounts, and writes the capture
where the agent is working. That is your computer, or the cloud workspace of the
agent if it runs there.

When you ask for the page in Figma and you have connected Figma to your agent, it
uploads the capture to a file in your own Figma account. Without that connection
it gives you the file, and you carry it yourself. Nothing is sent to the author.

The agent can read the capture and a picture of the page to check the result. What
your agent and Figma do with that content follows their own privacy policies.

## The Figma plugin

The plugin declares `"networkAccess": { "allowedDomains": ["none"] }` in its
manifest. It cannot make network requests of any kind. It only reads the
capture you hand it and creates layers in your Figma file.

## Children

Web to Layers is a developer and designer tool. It is not directed at children and
collects no data from anyone, including children.

## Changes

If this policy ever changes, the new version will be published in this file, in
the repository, with an updated date.

## Contact

Questions or concerns: open an issue at
<https://github.com/cjtm23/web-to-layers/issues>, or see <https://webtolayers.com/>.

---

# Política de privacidad — Web to Layers

**Última actualización: 22 de diciembre de 2026**

Web to Layers es una extensión de Chrome, un plugin de Figma y una skill para
agentes de IA que convierten una página web en capas editables de Figma.

## En corto

Web to Layers no tiene servidores. No recoge, transmite, vende ni comparte ningún
dato tuyo con nadie, tampoco con su autor. La extensión y el plugin trabajan dentro
de tu navegador y dentro de Figma, en tu propia máquina. La skill puede poner una
captura en tu propia cuenta de Figma, y solo cuando se lo pides.

No hay analítica, ni telemetría, ni informes de errores, ni publicidad, ni
cuentas de usuario.

## Qué toca la extensión, y por qué

| Qué | Por qué |
|---|---|
| El contenido de la página que capturas, y el de los marcos que contiene | Es justo lo que hace: Web to Layers lee el DOM renderizado y los estilos calculados de la página y los convierte en una descripción de diseño. Muchas páginas dibujan parte de sí mismas dentro de un `<iframe>`, así que el código de captura se ejecuta también en esos marcos. Solo lee una página cuando pulsas **Capture page** / **Pick element** o usas el atajo de teclado. |
| Las imágenes que esa página usa | Para colocarlas en el diseño hay que descargarlas e incrustarlas en la captura. Se piden al mismo sitio del que la página ya las carga. |
| Almacenamiento local del navegador | Tu última captura y tus preferencias de captura se guardan en `chrome.storage.local` para que el popup pueda seguir mostrándolas al reabrirlo. Nunca sale de tu navegador. La captura se borra con **Delete this capture** en el popup, y todo lo demás desinstalando la extensión. |
| Descargas | Solo cuando pulsas **Save as a file**, para escribir el archivo `.h2f.json` donde tú elijas. |

## Contraseñas y datos de tarjeta

Lo escrito en los campos de contraseña se sustituye por puntos. También los
códigos de un solo uso y el número, el código de seguridad y el vencimiento de
una tarjeta cuando la página marca esos campos con los valores estándar de
`autocomplete`. Un campo que la página no marca no se puede reconocer: por
ejemplo, una contraseña que decidiste mostrar.

De las direcciones web se quitan los códigos de acceso, los tokens y las firmas
que se pueden reconocer, y la dirección de la página se guarda sin su consulta.
Una captura puede incluir texto que está en la página pero no se ve. Revísala
antes de compartirla.

## Para qué se usan tus datos

El contenido de las páginas que capturas se usa solo para crear la captura que
pediste. La extensión lo procesa y lo guarda en tu propia computadora. No se envía al autor
ni a nadie, no se vende y no se usa para publicidad, decisiones de crédito ni
ningún otro fin. Ninguna persona lo lee. El uso de esta información cumple la
política de datos de usuario de la Chrome Web Store, incluidos los requisitos de
uso limitado.

## Permisos

- **`activeTab` y `scripting`** — hacen falta para ejecutar el código de captura
  en la pestaña en la que estás, y solo después de que invoques la extensión.
- **`storage`** — para recordar localmente tu última captura y tus ajustes.
- **`downloads`** — para guardar una captura como archivo `.h2f.json` cuando lo
  pides.
- **`clipboardWrite`** — la captura pasa al portapapeles en cuanto termina, que
  es como llega a Figma. La extensión solo escribe: no puede leer tu
  portapapeles, y no pide el permiso que se lo permitiría.
- **`unlimitedStorage`** — una captura de una página con imágenes incrustadas
  ocupa decenas de megas, por encima del tope que traen de serie las extensiones.
  Sin esto, recordar tu última captura falla justo en las páginas que más
  interesa capturar. Sigue guardando solo esa captura y tus ajustes, en tu
  propio disco.
- **`debugger`** — solo se usa si pides más de un ancho de viewport o un tema
  claro/oscuro forzado. Esas dos cosas no se pueden fingir desde la página: las
  media queries responden al viewport de verdad, y `prefers-color-scheme` lo
  decide tu sistema operativo. El protocolo de depuración de Chrome es lo único
  que puede con ambas, así que la extensión se engancha a la pestaña que estás
  capturando, fija el ancho o el esquema de color, y se suelta al terminar — por
  eso Chrome muestra una barra de «está depurando este navegador» mientras dura.
  Nunca se usa para leer tráfico de red, cookies ni almacenamiento, ni sobre una
  pestaña que no acabes de mandar capturar. Si dejas *Widths and themes* como
  viene, no se usa nunca.
- **`<all_urls>` (permisos de host)** — Web to Layers está pensado para funcionar en
  cualquier página que decidas capturar, así que no puede nombrar los sitios por
  adelantado. Es también lo que permite descargar las imágenes de la página sin
  que CORS lo bloquee. Nunca se usa para leer páginas en segundo plano: no se
  ejecuta nada hasta que invocas la extensión sobre una pestaña concreta.

## Dónde acaban las capturas

Una captura hecha con la extensión se queda en tu computadora. No hay transferencia automática de ningún
tipo: la llevas a Figma tú, copiando el JSON y pegándolo en el plugin, o
guardando el archivo `.h2f.json` y arrastrándolo a la ventana del plugin. En
medio no se manda nada a ningún sitio.

## La skill para agentes de IA

La skill funciona dentro del agente que ya usas, como Claude Code o Codex. Abre la
página en un navegador limpio, sin tus cuentas, y escribe la captura donde trabaja
el agente. Eso es tu computadora, o el espacio en la nube del agente si trabaja ahí.

Cuando pides la página en Figma y has conectado Figma a tu agente, sube la captura
a un archivo de tu propia cuenta de Figma. Sin esa conexión te da el archivo y lo
llevas tú. No se manda nada al autor.

El agente puede leer la captura y una imagen de la página para comprobar el
resultado. Lo que tu agente y Figma hacen con ese contenido sigue sus propias
políticas de privacidad.

## El plugin de Figma

El plugin declara `"networkAccess": { "allowedDomains": ["none"] }` en su
manifiesto. No puede hacer peticiones de red de ningún tipo. Solo lee la
captura que le das y crea capas en tu archivo de Figma.

## Menores

Web to Layers es una herramienta para desarrolladores y diseñadores. No está dirigida
a menores y no recoge datos de nadie, tampoco de menores.

## Cambios

Si esta política cambia alguna vez, la nueva versión se publicará en este
archivo, en el repositorio, con la fecha actualizada.

## Contacto

Dudas o problemas: abre una incidencia en
<https://github.com/cjtm23/web-to-layers/issues>, o mira <https://webtolayers.com/>.
