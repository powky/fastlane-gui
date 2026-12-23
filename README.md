<p align="center">
  <img src="web/icon.svg" alt="" width="80" height="80">
</p>

<h1 align="center">fastlane-gui</h1>

<p align="center">
  Publica todas tus apps en Google Play y TestFlight desde un panel web,
  en la computadora o en el teléfono. Tu Mac compila, y tus llaves nunca
  salen de ella.
</p>

<p align="center">
  <a href="#instalarlo">Instalarlo</a> ·
  <a href="#los-secretos-que-necesita">Los secretos que necesita</a> ·
  <a href="#agregar-una-app">Agregar una app</a> ·
  <a href="#seguridad">Seguridad</a> ·
  <a href="#probarlo-sin-publicar-nada">Pruébalo con datos de ejemplo</a>
</p>

![El panel con un build en marcha: los pasos que lleva, cuánto le falta, las apps con sus versiones y el historial de publicaciones](docs/images/home.png)

[fastlane](https://fastlane.tools) hace todo el trabajo de compilar, firmar y
subir una app, pero vive en la terminal. fastlane-gui le pone encima un panel
para todas tus apps: eliges una, le das a **Publicar** y miras cómo va.

<sub>Todas las capturas usan apps inventadas, las mismas que puedes
[probar](#probarlo-sin-publicar-nada) sin publicar nada.</sub>

## Qué hace

- **Publica con un botón.** En la pista interna o cerrada de Google Play y en
  TestFlight. Antes de empezar te enseña qué versión sale, quién la recibe y
  de qué commit.
- **No necesita que sepas fastlane.** Trae acciones listas para Expo, React
  Native, Flutter, Android y Xcode: dices dónde está la app y con qué cuenta
  se publica.
- **Respeta lo que ya tienes.** Si tu proyecto tiene un `Fastfile` o scripts
  en `package.json`, los encuentra y los pone como botones.
- **Enseña por dónde va**, con sus pasos, un estimado y la salida en vivo. Si
  falla, saca de la salida las líneas que dicen por qué.
- **Guarda todo.** Cada publicación queda con su salida, su versión, su commit
  y su AAB, APK o IPA, en una base SQLite que se copia cada día.
- **Aguanta los cortes.** Si se cae la red o se reinicia el panel, el build
  sigue y todo se pone al día después.
- **Se maneja también desde la terminal**, así que sirve para tus scripts y
  para agentes como Claude Code.

## Cómo se ve

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/app.png" alt="La pantalla de una app: su versión, los números de build, el código y las acciones para publicar">
      <p align="center"><b>Cada app</b>, con lo que puede publicar</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/publish.png" alt="La pregunta antes de publicar: la pista, las novedades, la versión, quién la recibe y el commit">
      <p align="center"><b>Antes de publicar</b>, qué sale y para quién</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/run.png" alt="Una publicación terminada, con sus pasos, el archivo que dejó y su salida completa">
      <p align="center"><b>Cada publicación</b>, con su salida y su archivo</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/create.png" alt="El formulario para crear una app: qué quieres hacer con ella y con qué se publica">
      <p align="center"><b>Crear una app</b> sin escribir un Fastfile</p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/phone-home.png" alt="Las apps y un build en marcha, en el teléfono" width="200">
  &nbsp;
  <img src="docs/images/phone-app.png" alt="Una app, en el teléfono" width="200">
  &nbsp;
  <img src="docs/images/phone-run.png" alt="Una publicación terminada, en el teléfono" width="200">
  &nbsp;
  <img src="docs/images/phone-create.png" alt="Crear una app desde el teléfono" width="200">
</p>

## Lo que hace falta

- **Una Mac.** Apple solo deja compilar para iOS en macOS.
- **[Node](https://nodejs.org) 24 o más nuevo.** Nada más que instalar con
  npm: el panel no tiene dependencias.
- **[fastlane](https://docs.fastlane.tools/getting-started/ios/setup/)**:
  `brew install fastlane`.
- **Para Android:** Java y el SDK de Android, como para compilar tu app. Flutter
  pide además las *Command-line Tools* del SDK; `flutter doctor` te dice si
  faltan.
- **Para iOS:** Xcode, con tu cuenta de Apple abierta en Settings → Accounts.
- **Si quieres**, un server Linux que esté siempre encendido, para que el
  panel responda aunque la Mac duerma.

## Los secretos que necesita

**Ninguno va en este repositorio.** Los archivos se quedan en tu Mac, y al panel
solo le dices en qué ruta están. Lo único que llega a saber de ellos es si
existen y, de la cuenta de Google, el correo que tienes que invitar.

### Los de las tiendas

| Secreto | Para qué | De dónde sale | Dónde queda |
| --- | --- | --- | --- |
| **Llave JSON de una cuenta de servicio** | Publicar en Google Play | [Google Cloud](https://console.cloud.google.com/iam-admin/serviceaccounts) | Donde tú quieras, en tu Mac |
| **Llave de subida** (`.jks` o `.p12`) y su **`key.properties`** | Firmar los builds de Android | La tuya de siempre, o la crea el panel | En tu proyecto, o en `~/.fastlane-gui/keys/` |
| **Llave de API** (`.p8`) | Subir a TestFlight | [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api) | Donde tú quieras, en tu Mac |
| **Key ID**, **Issuer ID** y **Team ID** | Decir de quién es esa llave y con qué equipo se firma. No son secretos | App Store Connect y [Apple Developer](https://developer.apple.com/account) | `~/.fastlane-gui/accounts.json`, en tu Mac |

Solo necesitas los de la tienda donde publicas. Una misma cuenta sirve para
todas tus apps: se guarda una vez, en **Ajustes → Cuentas de las tiendas**.

<details>
<summary><b>Google Play, paso a paso</b></summary>

1. En [Google Cloud](https://console.cloud.google.com), crea un proyecto o usa
   uno que ya tengas, y activa la **Google Play Android Developer API**.
2. En **IAM y administración → Cuentas de servicio**, crea una. No le des
   ningún rol: sus permisos se dan en Play Console.
3. En esa cuenta, **Claves → Agregar clave → JSON**. Se descarga un archivo:
   guárdalo fuera de cualquier repositorio, por ejemplo en `~/llaves/`, con
   `chmod 600`.
4. En [Play Console](https://play.google.com/console), **Usuarios y permisos →
   Invitar a usuarios nuevos**, con el correo de la cuenta de servicio (el
   panel te lo enseña con un botón para copiarlo). Dale solo las apps que va a
   publicar, y solo el permiso **Lanzar apps a los segmentos de pruebas**: con
   ese no puede publicar en producción.
5. **La primera versión de una app nueva se sube a mano** en Play Console.
   Hasta entonces la API no la conoce.

Para comprobarlo, corre **Qué hay en Google Play** en la app: no cambia nada.

</details>

<details>
<summary><b>La firma de Android, paso a paso</b></summary>

Es la *llave de subida*: con ella Google comprueba que el bundle es tuyo. Si la
app ya está en Google Play, tiene que ser la misma de siempre.

El panel la lee de un `key.properties`, el mismo archivo que usan las guías de
Flutter y de Android:

```properties
storeFile=/Users/tu-usuario/llaves/mi-app/upload-keystore.jks
storePassword=…
keyAlias=upload
keyPassword=…
```

- Si tu proyecto ya tiene uno en `android/`, el panel lo encuentra.
- Si la app es nueva, **Crear una llave nueva** la hace por ti con una
  contraseña al azar. Queda en `~/.fastlane-gui/keys/<paquete>/`.

**Guarda la llave y su `key.properties` en tu gestor de contraseñas.** Si los
pierdes, tienes que pedirle a Google que te cambie la llave de subida.

La contraseña llega a Gradle por el entorno: no sale en la salida ni en la
lista de procesos.

</details>

<details>
<summary><b>App Store Connect, paso a paso</b></summary>

1. En [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api),
   **Usuarios y acceso → Integraciones → App Store Connect API**, crea una
   llave de equipo con el rol **App Manager**.
2. Descarga el `.p8`. **Apple solo lo deja bajar una vez**: guárdalo en tu Mac,
   fuera de cualquier repositorio, y en tu gestor de contraseñas.
3. Anota el **Key ID**, que está junto a la llave, y el **Issuer ID**, arriba
   en esa misma página.
4. El **Team ID** está en [developer.apple.com](https://developer.apple.com/account)
   → Membership.
5. La app tiene que existir en App Store Connect, con su bundle ID.

Quien firma es tu cuenta de Apple abierta en Xcode; la llave es para subir y
para saber qué número de build sigue.

</details>

### Los del panel

| Secreto | Para qué | De dónde sale | Dónde queda |
| --- | --- | --- | --- |
| **Contraseña del panel** | Entrar desde el teléfono u otra computadora | La creas tú en **Ajustes** | En la base, como huella scrypt |
| **Token de la Mac** | Que solo tu Mac pueda recibir trabajos | Lo inventa `install.sh` | `~/.fastlane-gui/config.json`, y en la base solo su huella |
| **Tu llave de ssh** | Llegar al server, si usas uno | La que ya usas para entrar | `~/.ssh`, donde siempre |

Los `.env` de tus proyectos se quedan donde están. El agente los lee en tu Mac,
solo para [tapar sus valores](#seguridad) en la salida.

## Instalarlo

```bash
git clone https://github.com/powky/fastlane-gui.git
cd fastlane-gui
```

### Todo en tu Mac

Lo más simple. El panel responde mientras la Mac esté despierta.

```bash
./install.sh
```

### Con un server que siempre está encendido

El panel, la cola y el historial viven en el server, y la Mac se conecta sola
por un túnel de ssh. Si la Mac duerme, lo que pidas espera hasta 12h a que
vuelva.

```bash
./install.sh --server usuario@mi-server
```

El server necesita Linux con systemd, Node 24 o más nuevo, y que puedas entrar
por ssh con tu llave. Con `--jump usuario@otro-equipo` la Mac prueba ese camino
cuando no llega directo, por ejemplo por una VPN.

### Entrar

```bash
fastlane-gui open
```

Abre el panel en tu Mac, ya con tu sesión, en
[fastlane.localhost:4970](http://fastlane.localhost:4970).

**Desde el teléfono u otra computadora** hacen falta dos cosas, porque de fábrica
el panel solo le responde a tu Mac:

1. Ábrelo a tu red con `./install.sh --lan`. Queda en `http://<dirección>:4970`,
   con la dirección del server o la de tu Mac, según dónde viva. Con `--local`
   se vuelve a cerrar.
2. Crea una contraseña en **Ajustes**. Hasta que la crees, nadie más puede
   entrar.

### Actualizarlo y quitarlo

```bash
git pull && ./install.sh
```

Recuerda tus opciones, y no toca tus apps, el historial ni lo que esté
compilando. Para quitarlo de la Mac, `./install.sh --uninstall`: deja tus datos
en `~/.fastlane-gui`. Si usas un server, ahí se apaga con
`systemctl --user disable --now fastlane-gui`.

## Agregar una app

**Agregar app** busca los proyectos que tienes en `~/dev` y te deja elegir uno.
Con **Crear a mano** le dices tú la carpeta. En los dos casos eliges qué
quieres hacer con ella:

- **Acciones listas para usar.** No hace falta que el proyecto tenga fastlane.

  | Acción | Expo | React Native | Flutter | Android | Xcode |
  | --- | :-: | :-: | :-: | :-: | :-: |
  | Prueba en Google Play (interna o cerrada) | ✓ | ✓ | ✓ | ✓ | |
  | TestFlight | ✓ | ✓ | ✓ | | ✓ |
  | Bundle de Google Play, sin subirlo | ✓ | ✓ | ✓ | ✓ | |
  | APK para instalar a mano | ✓ | ✓ | ✓ | ✓ | |
  | Qué hay en Google Play | ✓ | ✓ | ✓ | ✓ | |

  El número de build sale de la tienda: el último que tenga, más uno. Si tu
  proyecto ya se numera solo, se respeta. No se escribe nada en él, salvo lo que
  deja su propia compilación.
- **Lo que el proyecto ya sabe hacer**: las lanes de su `Fastfile` y los scripts
  de su `package.json`.
- **Un comando tuyo.** Como va a correr en tu Mac, tu Mac te pregunta antes de
  aceptarlo.

Pasar a producción se queda en Play Console y en App Store Connect, con tu
clic.

## Desde la terminal

```bash
fastlane-gui                                   # la Mac, lo que corre y tus apps
fastlane-gui actions mi-app                    # lo que puede hacer, y con qué datos
fastlane-gui run mi-app google-play --track internal --notes "Arreglos"
fastlane-gui logs last                         # la salida del último
fastlane-gui help
```

`run` sigue el trabajo hasta que termina y sale con 0 solo si salió bien, así
que se puede encadenar en un script. Con `--json` responde en JSON.

Un agente como Claude Code puede publicar con el mismo comando. Lo que llega a
todo el mundo se queda esperando tu permiso en el panel, y el comando termina
con 3.

## Seguridad

Un panel que lanza comandos en tu Mac merece cuidado. Así está hecho:

- **Tus llaves no salen de la Mac.** El panel recibe nombres y rutas. Además,
  el agente tapa con asteriscos los valores de tus `.env` y las contraseñas de
  tu firma en la salida, antes de mandarla. Es una red para accidentes: un
  programa que quiera disfrazar un valor todavía puede.
- **El panel no puede mandar comandos.** Pide acciones por su nombre, y el
  comando de cada una está en tu Mac. Desde la web solo se agrega lo que tu
  proyecto ya tiene o lo que tú permites en la pantalla de la Mac, que te
  enseña cada comando entero antes de aceptarlo.
- **Agregar una app no corre nada de ella.** Solo lee sus archivos. Ni a git le
  pregunta hasta que lanzas algo.
- **De fábrica no está en la red.** Solo le responde a tu Mac, hasta que lo
  instales con `--lan`.
- **Lo que llega a todo el mundo es siempre un clic.** Una acción marcada para
  «Todos» que se pida desde la terminal espera tu permiso en el panel. Es un
  freno contra descuidos, no contra quien ya controle tu Mac.
- **La Mac se conecta de adentro hacia afuera**, por ssh, y no abre ningún puerto
  a la red. El agente y el comando hablan con el panel por un archivo que solo
  tú puedes abrir.
- **Las sesiones** van en un encabezado y no en una cookie, porque las cookies
  se comparten entre todos los puertos de una dirección. Se cierran tras 90
  días sin uso, y cinco contraseñas malas seguidas hacen esperar.

Lo que tienes que saber:

- **En tu red va sin HTTPS.** Entre la Mac y el server todo va por ssh, pero lo
  que abre el teléfono viaja sin cifrar por el wifi. **No lo abras a
  Internet:** para entrar desde fuera usa una VPN como Tailscale o WireGuard.
- **El server es de confianza.** Quien pueda correr programas ahí con tu
  usuario puede lanzar las acciones que ya existen, aunque no inventar otras ni
  leer tus llaves.
- **Si compartes tu Mac con otras cuentas**, una de ellas podría ocupar el puerto
  del panel mientras está apagado y enseñarte una página falsa. El token de la
  Mac no le llega, pero la sesión que guarda tu navegador sí.

¿Encontraste un problema? Repórtalo en privado, en **Security → Report a
vulnerability**.

## Cómo está hecho

```
 navegador ──────► panel (server/)  ◄──── túnel de ssh ────  agente (agent/)  ──► fastlane
 teléfono           cola · SQLite                              en tu Mac            gradle · xcodebuild
```

- **[`server/`](server)**: el panel, su API, la cola y la base.
- **[`agent/`](agent)**: lo que corre en la Mac. Toma trabajos de la cola, los
  lanza y manda la salida y los archivos.
- **[`recipes/`](recipes/fastlane/Fastfile)**: las lanes detrás de las acciones
  listas para usar.
- **[`web/`](web)**: la interfaz, sin framework ni compilación.
- **[`shared/`](shared)**: lo que usan los tres, como el formato de una app.

Cada trabajo escribe su salida en un archivo de la Mac y deja su código de
salida en otro. Por eso el agente puede reiniciarse a mitad de un build y
seguirlo donde iba.

<details>
<summary><b>El archivo de una app</b></summary>

Queda en `~/.fastlane-gui/apps/<id>.json`, en la Mac. Lo escribe el panel, y
también se puede editar a mano: se lee al guardarlo, y si tiene un error el
panel lo dice sin tumbar la app.

```json
{
  "id": "mi-app",
  "name": "Mi app",
  "folder": "~/dev/mi-app",
  "icon": "assets/icon.png",
  "packages": { "android": "com.example.app", "ios": "com.example.app" },
  "versions": { "version": { "file": "app.json", "json": "expo.version" }, "android": { "last": true } },
  "setup": { "kind": "expo", "google": "mi-cuenta", "signing": "~/llaves/mi-app/key.properties" },
  "actions": [
    { "id": "google-play", "recipe": "google-play" },
    {
      "id": "screenshots",
      "group": "other",
      "label": "Subir capturas",
      "command": ["fastlane", "ios", "screenshots", "device:{device}"],
      "inputs": [{ "id": "device", "type": "choice", "label": "Aparato", "options": [{ "value": "phone", "label": "iPhone" }, { "value": "pad", "label": "iPad" }] }],
      "artifacts": [{ "kind": "zip", "path": "fastlane/screenshots/*.zip" }]
    }
  ]
}
```

En las acciones que no son recetas:

- **`command`**: el programa y sus argumentos, por separado. No pasa por un
  shell. `{dato}` se cambia por lo que se elija, y si está vacío se quita el
  argumento entero.
- **`where`**: `mac` va de uno en uno, para lo que compila; `mac-light` corre
  enseguida, para lo que tarda segundos; `auto` lo decide
  tu propia cola, si tienes una.
- **`group`**: `release`, `build`, `ota`, `versions`, `checks`, `tests` u
  `other`.
- **`audience`**: `testers` o `everyone`. Sin él, no publica nada.
- **`bumps`**: los números que sube (`android`, `ios`), para enseñar la versión
  que sale.
- **`keys`**: lo que tiene que estar en la Mac para poder lanzarla.
- **`phases`**: sus pasos, como `[["Compilando", "> Task :"], …]`: un nombre y
  la expresión que lo anuncia en la salida.

En `versions`, cada número sale de un archivo, con `json` (un camino) o
`pattern` (una expresión con un grupo), o es el último que publicó una receta
(`"last": true`).

</details>

<details>
<summary><b>Tu propia cola</b></summary>

Si ya tienes algo que reparte el trabajo pesado de tu Mac, o que lo manda a otro
equipo, el agente puede pasar por ahí. En `~/.fastlane-gui/config.json`:

```json
{
  "queue": {
    "mac": ["mi-cola", "--local", "{folder}", "--"],
    "auto": ["mi-cola", "{folder}", "--"],
    "waiting": [["turno (\\d+) de (\\d+)", "En cola, turno $1 de $2"]],
    "running": "empezando"
  }
}
```

`waiting` y `running` son cómo anuncia tu cola la espera y el arranque: el
panel lo enseña y no cuenta ese rato como compilación.

Ahí mismo van `projects`, las carpetas donde se buscan proyectos, y
`reconnect`, un comando que abre el camino al server cuando no se llega.

</details>

<details>
<summary><b>Datos y copias</b></summary>

- **El panel** guarda su base, los archivos de los últimos 4 trabajos de cada
  app que dejaron alguno y 14 copias diarias. En un server, en
  `~/.local/share/fastlane-gui`; en la Mac, en `~/.fastlane-gui/panel`.
- **La Mac** guarda en `~/.fastlane-gui` tus apps, tus cuentas, el token, los
  archivos de los últimos 12 trabajos y 7 copias de la base.

Para volver a una copia: apaga el panel, borra `panel.db-wal` y `panel.db-shm`,
pon la copia como `panel.db` y enciéndelo.

</details>

## Probarlo sin publicar nada

```bash
npm run demo
```

Abre [localhost:4971](http://localhost:4971) con las apps inventadas de las
capturas. La contraseña es `demo demo demo`. Nada se compila ni se publica: un
fastlane de mentira imprime lo que imprimiría el de verdad.

Las pruebas levantan un panel y un agente de verdad, y repiten los ataques que
se encontraron al [revisar su seguridad](test/security.test.mjs):

```bash
npm test
```

## Qué está probado

- **Google Play**, con una app de Expo de verdad: la receta la compiló, la firmó
  y la subió, y Google Play la aceptó en su modo de validación, que revisa todo
  sin publicar.
- **Flutter y Android** (con las versiones 8 y 9 del plugin de Gradle): el bundle
  sale firmado y con el número que le toca.
- **TestFlight:** la receta todavía no se ha corrido con una cuenta de verdad. Si
  la pruebas, cuéntame cómo te fue en un
  [issue](https://github.com/powky/fastlane-gui/issues).
- **React Native sin Expo:** usa los mismos pasos que Android, pero nadie la ha
  probado con un proyecto real.
- El panel corre en macOS y en Linux, y las pruebas pasan con Node 24 y 26.

La interfaz está en español.

## Licencia

[MIT](LICENSE). fastlane-gui no es parte de fastlane ni está afiliado a sus
autores, a Google ni a Apple.
