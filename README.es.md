<p align="center">
  <img src="web/icon.svg" alt="" width="80" height="80">
</p>

<h1 align="center">fastlane-gui</h1>

<p align="center">
  Compila, firma y publica todas tus apps desde el navegador o el teléfono.<br>
  Tu Mac hace el trabajo, y tus llaves nunca salen de ella.
</p>

<p align="center"><a href="README.md">English</a> · <b>Español</b></p>

<p align="center">
  <a href="#instalarlo">Instalarlo</a> ·
  <a href="#cualquier-tipo-de-app">Cualquier tipo de app</a> ·
  <a href="#las-novedades-salen-de-tus-commits">Novedades desde tus commits</a> ·
  <a href="#en-tu-homelab">Homelab</a> ·
  <a href="#solo-con-comandos">Solo con comandos</a> ·
  <a href="#los-secretos-que-necesita">Los secretos que necesita</a> ·
  <a href="#seguridad">Seguridad</a>
</p>

> [!IMPORTANT]
> **De momento, fastlane-gui es para macOS.** Quien compila es tu Mac, la única computadora que puede firmar para iOS. El
> panel también puede vivir en un [server con Linux](#en-tu-homelab) que siempre esté encendido. Compilar para Android en
> un Linux sin Mac ya funciona, pero es un experimento.

![El panel con una compilación en marcha: los pasos que lleva, cuánto le falta, las apps con sus versiones y el historial de publicaciones](docs/images/es/home.png)

[fastlane](https://fastlane.tools) hace todo el trabajo de compilar, firmar y subir una app, pero vive en la terminal.
fastlane-gui le pone encima un panel para todas tus apps: eliges una, le das a **Publicar** y miras cómo va.

<sub>Todas las capturas usan apps inventadas, las mismas que puedes [probar](#probarlo-sin-publicar-nada).</sub>

## Instalarlo

### Con tu IA

Copia esto y pégaselo a Claude Code, Codex, Cursor o la que uses en tu Mac:

```text
Lee https://raw.githubusercontent.com/powky/fastlane-gui/main/AGENTS.md y prepara fastlane-gui en esta computadora con mis apps.
```

Ella lo instala, busca lo que le falta a tu Mac, agrega tus apps y hace la primera compilación. [AGENTS.md](AGENTS.md) le
explica cada paso y cómo comprobarlo, lo que nunca debe hacer, y cómo compilar y publicar por ti después. Nunca necesita
tus contraseñas, solo la ruta de tus llaves. Tampoco necesita la página: [todo es también un comando](#solo-con-comandos),
con sus respuestas en JSON.

### Por tu cuenta

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash
```

Después ábrelo, ya con tu sesión:

```bash
fastlane-gui open
```

Eso es todo. No tiene dependencias: solo necesita [Node](https://nodejs.org) 24 o más nuevo, y te ofrece instalarlo si
no lo tienes. Lo que tus apps necesitan para compilar, como Java, el SDK de Android o CocoaPods, [lo busca y lo instala
por ti](#instala-lo-que-falta).

<details>
<summary><b>Prefiero leerlo antes de correrlo</b></summary>

```bash
git clone https://github.com/powky/fastlane-gui.git
cd fastlane-gui
./install.sh
```

`./install.sh --help` dice todo lo que puede hacer. Deja el programa en `~/.local/lib/fastlane-gui`, tu configuración en
`~/.fastlane-gui`, y un servicio que macOS o systemd mantienen corriendo.

</details>

## Qué hace

- **Publica con un botón** en la prueba interna o la cerrada de Google Play, y en TestFlight. Antes de empezar te dice en
  una frase qué versión sale, desde qué código y a quién le llega. Empieza con lo que elegiste la última vez, en cualquier
  aparato, menos a cuánta gente le llega en producción: eso se decide cada vez.
- **No empieza lo que va a fallar.** Si a tu Mac le falta un programa que esa compilación necesita, el botón lo instala.
- **La lleva el resto del camino.** La versión que tus testers probaron pasa [a todo el
  mundo](#de-tus-testers-a-todo-el-mundo) en Google Play, o a la revisión de la App Store, sin volver a compilarla.
  Siempre espera el sí de una persona, que antes lee su versión, su commit, lo que no tiene commit y lo que cambió desde
  que se pidió.
- **Enseña dónde está cada versión.** Qué tienen tus testers, qué está revisando Apple y qué tiene todo el mundo, en cada
  tienda. El siguiente paso es [un botón en su lugar](#de-tus-testers-a-todo-el-mundo).
- **Redacta las novedades** de cada versión [con tus commits](#las-novedades-salen-de-tus-commits) y la IA que ya usas, y
  tú tienes la última palabra.
- **Cambia su ficha en cada tienda**: [los textos y las capturas](#su-ficha-en-cada-tienda) que ve la gente, en cada
  idioma. Allí no llega nada hasta que lo publicas.
- **Se llena solo.** Elige la carpeta de una app: su icono, sus identificadores, su versión, su rama y su firma salen de
  ahí.
- **Saca archivos firmados sin subirlos**: un APK para un teléfono, un AAB, los dos, un IPA, o la app para el simulador.
- **Te deja elegir qué compilar**: el flavor y el tipo de build en Android, el scheme y la configuración en iOS, el
  perfil de `eas.json` y [la rama](#otra-rama-sin-tocar-la-tuya).
- **Respeta lo que ya tienes.** Las lanes de tu `Fastfile` y los scripts de tu `package.json` se vuelven botones.
- **Enseña por dónde va**, con sus pasos, un estimado y la salida en vivo.
- **Dice cómo terminó**: qué salió, a quién le llega y qué sigue. Si falló, qué pasó en palabras simples y qué hacer, con
  un botón cuando lo hay. Lo que no sabe, lo dice, y te lo puede explicar la IA que ya tienes.
- **Guarda todo**: la salida, la versión, el commit y el archivo de cada publicación, en una base SQLite que se copia
  cada día.
- **Aguanta los cortes.** Si se cae la red o se reinicia el panel, la compilación sigue y todo se pone al día después.
- **Funciona sin la página.** Todo se puede hacer con comandos: tú, un script o tu IA.
- **Habla español e inglés**, en la computadora y en el teléfono.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/es/app.png" alt="La página de una app: su versión, dónde está cada versión en las tiendas, lo que puede publicar y sus novedades">
      <p align="center"><b>Cada app</b>, con sus versiones en las tiendas</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/es/question.png" alt="La pregunta antes de publicar: una frase con la versión, a dónde va y a quién le llega, y sus novedades">
      <p align="center"><b>Antes de que salga</b>: qué, a dónde y a quién</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/es/notes.png" alt="Las novedades de una versión, redactadas por una IA, con los commits de donde salen y la versión desde la que se cuenta">
      <p align="center"><b>Las novedades</b>, desde la versión que tiene la gente</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/es/listing.png" alt="La ficha de una app en la tienda: sus capturas de Google Play, que se ordenan arrastrándolas">
      <p align="center"><b>Su ficha en la tienda</b>, textos y capturas</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/es/run.png" alt="Una compilación terminada: qué salió, un código para instalar el APK en un teléfono, sus pasos y sus archivos">
      <p align="center"><b>Cómo terminó</b>, y qué sigue</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/es/failed.png" alt="Una compilación que falló: qué pasó en palabras simples, el comando que lo resuelve y un botón para probar otra vez">
      <p align="center"><b>Por qué falló</b>, y cómo se resuelve</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/es/add.png" alt="Agregando una app: su nombre, versión, paquete, rama y flavors, todo leído de su carpeta">
      <p align="center"><b>Agregar una app</b>: su carpeta dice el resto</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/es/missing.png" alt="La página de una app de Flutter que dice que falta Flutter, con un botón para instalarlo">
      <p align="center"><b>Lo que falta</b>, con un botón para instalarlo</p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/es/phone-home.png" alt="Las apps y una compilación en marcha, en el teléfono" width="200">
  &nbsp;
  <img src="docs/images/es/phone-app.png" alt="Una app, en el teléfono" width="200">
  &nbsp;
  <img src="docs/images/es/phone-question.png" alt="Lanzando una versión para el 10% de la gente, en el teléfono" width="200">
  &nbsp;
  <img src="docs/images/es/phone-run.png" alt="Una compilación terminada, en el teléfono" width="200">
</p>

## Cualquier tipo de app

**Agregar app** enseña los proyectos de `~/dev`, o te deja elegir otra carpeta. Reconoce cada uno por sus archivos, tenga
fastlane o no. Todo se lee de ahí: el nombre, el icono, el bundle ID, la versión, la rama, los flavors y los schemes, la
firma, y las lanes que ya tenga. Solo pregunta lo que falte.

Una vez agregada, su página es para ejecutar. Lo que es la app solo se cambia en su carpeta, y cómo se publica, en
**Configurar**.

| Proyecto | De qué se encarga |
| --- | --- |
| **Expo** | Los paquetes, `expo prebuild` cuando `android/` e `ios/` no están en git, y CocoaPods |
| **React Native** | Los paquetes y CocoaPods |
| **Flutter** | Sus paquetes, el Dart que genera `build_runner` y CocoaPods |
| **Capacitor** | Los paquetes, compilar la web y `cap sync` |
| **Kotlin o Java** | Gradle, con el Java que acepta tu versión de Gradle |
| **Swift u Objective-C** | CocoaPods, Carthage, los paquetes de Swift, y el proyecto si lo genera XcodeGen o Tuist |
| **Kotlin Multiplatform** | Los dos lados |
| **Cualquier otra cosa** | Tú escribes su comando, y tu Mac te pregunta antes de aceptarlo |

Los paquetes se instalan con el gestor del proyecto: npm, pnpm, Yarn o Bun, también en un monorepo. Solo se instalan otra
vez cuando cambia el archivo de bloqueo.

| Puede | Expo | React Native | Flutter | Capacitor | Kotlin | Swift |
| --- | :-: | :-: | :-: | :-: | :-: | :-: |
| Publicar en la prueba de Google Play | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Publicar en TestFlight | ✓ | ✓ | ✓ | ✓ | | ✓ |
| Llevarla de los testers a todos en Google Play | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Mandarla a la App Store y lanzarla | ✓ | ✓ | ✓ | ✓ | | ✓ |
| APK firmado, AAB o los dos | ✓ | ✓ | ✓ | ✓ | ✓ | |
| IPA firmado | ✓ | ✓ | ✓ | ✓ | | ✓ |
| App para el simulador | ✓ | ✓ | ✓ | ✓ | | ✓ |

Cuando publica, el número de build sale de la tienda: el último que tenga, más uno. Si tu proyecto ya se numera solo, se
respeta. No se escribe nada en él, salvo lo que deja su propia compilación.

### De tus testers a todo el mundo

Lo que tus testers ya probaron no hay que compilarlo otra vez. La primera pestaña de una app dibuja el camino de sus
versiones en cada tienda, y al lado de cada una está lo que se puede hacer desde ahí: **Lanzar a producción**,
**Aumentar**, **Mandar a revisión**… Si la app todavía no tiene esa acción, al presionar el botón se agrega.
`fastlane-gui stores mi-app` dice lo mismo en la terminal. Google dice cuáles está revisando y cuáles rechazó, pero no
desde cuándo está ahí una versión, así que el panel solo sabe las fechas de lo que salió de él.

Estas son las acciones detrás de esos botones. También se agregan en **Configurar → Agregar más acciones**, o con
`fastlane-gui edit mi-app --add google-play-production,google-play-rollout`:

| Acción | Qué hace |
| --- | --- |
| `google-play-production` | Lleva a producción la versión más nueva de una prueba: a todos, o primero al 5, 10, 25 o 50% |
| `google-play-rollout` | Le da esa versión a más gente, a todos, o a nadie más. Una que se detuvo puede seguir |
| `app-store-review` | Manda a Apple el build más nuevo de TestFlight. Cuando la aprueban sale sola, cuando tú digas, o poco a poco en 7 días |
| `app-store-release` | Lanza la versión aprobada que te espera. A una que sale poco a poco, la pausa, la reanuda o se la da a todos |
| `apple-device` | Registra un iPhone o un iPad, para que se pueda instalar en él un IPA firmado. Te ofrece los que conoce tu Mac |

Las cuatro primeras les llegan a todos, así que esperan el sí de una persona. Miran antes de cambiar nada, y cuando una
tienda pide algo más, como las capturas, dicen qué es y dónde se completa. Detener un lanzamiento nunca espera por otra
cosa: lo que se lo iba a dar a más gente, y no había empezado, se cancela.

### Otra rama, sin tocar la tuya

Elige una rama, de tu Mac o del servidor, y se compila en su propia copia. Tu carpeta se queda como está, con lo que
tengas a medias: como mucho, se le anota un número de build que ya salió. La copia trae los archivos que git ignora y una
compilación necesita, como `.env` o `google-services.json`, y guarda sus dependencias para la próxima vez. Las ramas del
servidor aparecen después de **Buscar ramas nuevas**.

### Instala lo que falta

```bash
fastlane-gui doctor          # lo que tus apps necesitan, lo que hay y dónde está
fastlane-gui doctor --fix    # instala lo que falta con Homebrew
```

Mira lo que pide cada proyecto (su Gradle, su `.nvmrc`, su Podfile, su archivo de bloqueo) y no una lista fija. Dónde
encontró cada cosa queda guardado, y cada compilación arranca con eso: da igual si tu terminal no sabe dónde están Java o
el SDK de Android. El panel también lo dice, con un botón para instalar.

### Compilar más rápido, si quieres

El panel sugiere los aceleradores que le sirven a cada app, y tú los activas con un clic. Solo cambian cómo se compila,
nunca tu proyecto.

| Acelerador | Qué hace | Para |
| --- | --- | --- |
| **ccache** | Recuerda el C++ que ya se compiló | Expo, React Native, Flutter, Android |
| **Caché de Gradle** | Reusa lo que dejó cada paso, y corre pasos a la vez | Android |
| **Más memoria para Gradle** | 4GB en vez de 2GB, con 16GB de memoria o más | Android |
| **Solo procesadores de teléfono** | Deja fuera x86, que casi solo usan los emuladores | Expo, React Native |
| **Conservar la carpeta nativa** | No corre `prebuild` otra vez si no cambió nada nativo | Expo |
| **Caché de compilación de Xcode** | Recuerda el Swift, el C y el Objective-C que ya se compiló | iOS, con Xcode 26 o más nuevo |

Con una app de Expo de verdad, en una Mac con M3 y 16GB, compilar otra vez tras cambiar solo JavaScript pasó **de 4min 51s
a 43s** con ccache, la caché de Gradle, más memoria y la carpeta nativa conservada.

## Las novedades salen de tus commits

Cada versión tiene su texto para la tienda, en la página de la app y en la pregunta antes de publicar. Escríbelo tú, o
dale a **Recolectar cambios**: lee los commits, y la IA que ya tienes en tu Mac los redacta para la gente. Sirven **Claude
Code**, **Codex**, **Gemini CLI** o un comando tuyo. Si no hay ninguna, te da la lista de los cambios. En cualquier caso
es un borrador que puedes editar, y lo que había antes se puede recuperar.

**Cuenta desde la versión que tiene la gente, no desde tu último build.** Si en la tienda está la 2.0 y tus testers
recibieron cinco builds de la 2.1, las novedades de la 2.1 siguen siendo todo desde la 2.0:

- Para saber cuál tiene la gente, le pregunta a Google Play con tu cuenta, y a la App Store como lo haría cualquiera.
- Para saber qué commit era, mira lo que salió del panel, tus etiquetas de git, y el commit que escribió ese número en el
  proyecto.
- Siempre dice desde cuál cuenta y por qué, y puedes elegir otra.

El texto es de la versión, así que el próximo build lo encuentra escrito. Va con el build a Google Play y a TestFlight, y
con la versión cuando la mandas a la App Store. Una lane tuya que lea `options[:notes]` u `options[:changelog]` [también
lo recibe](docs/reference.es.md#los-datos-que-pide).

## Su ficha en cada tienda

El nombre, las descripciones, las palabras clave y las capturas de tu app, en cada idioma y para las dos tiendas, en un
solo sitio: **Ficha de la tienda**, en la página de la app. El panel trae lo que tiene cada tienda y lo cambias ahí,
también desde el teléfono. Cuenta los caracteres, avisa de lo que suele hacer que rechacen una ficha, y lleva cada captura
de la App Store al dispositivo de su tamaño.

Nada llega a la tienda hasta que le das a **Publicar la ficha** y dices que sí a la lista de lo que cambia, con el antes y
el después. Solo se toca eso, y lo que alguien cambió allí mientras tanto no se pisa. En la App Store los textos van con
una versión: cuando no hay ninguna que editar, dice qué se puede cambiar ya, que es el texto promocional, y guarda lo
demás para la próxima.

```bash
fastlane-gui listing mi-app --export ./listing   # en las carpetas de fastlane, para ti o para tu IA
fastlane-gui listing mi-app --import ./listing   # toma lo que cambió en ellas
fastlane-gui run mi-app google-play-listing      # la publica, cuando una persona dice que sí
```

## En tu homelab

El panel puede vivir en un server que siempre está encendido, y la Mac se conecta sola a él. Si la Mac duerme, lo que
pidas espera hasta 12h a que vuelva.

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash -s -- --server usuario@server --lan
```

```
 tu teléfono ────►  server, siempre encendido          tu Mac
 tu laptop          el panel, su cola y su      ◄────  el agente, tu código y tus llaves
                    base de datos                ssh   gradle · xcodebuild · fastlane
```

Funciona con systemd o con Docker. **[La guía del homelab](docs/homelab.es.md)** lo tiene todo: Docker, solo Linux para
Android, tu propio dominio con HTTPS, Tailscale, las copias de seguridad y cómo mudarlo a otro server.

## Los secretos que necesita

**Ninguno va en este repositorio ni al panel.** Los archivos se quedan en tu Mac, y tú solo dices dónde están. Solo
necesitas los de la tienda donde publicas. Para un APK, solo la llave de Android, que te la puede hacer él.

| Secreto | Para qué | De dónde sale | Dónde queda |
| --- | --- | --- | --- |
| **Llave JSON de una cuenta de servicio** | Publicar en Google Play | [Google Cloud](https://console.cloud.google.com/iam-admin/serviceaccounts) | Donde tú quieras, en tu Mac |
| **Llave de subida** (`.jks` o `.p12`) y su **`key.properties`** | Firmar los builds de Android | La tuya de siempre, o la crea el panel | En tu proyecto, o en `~/.fastlane-gui/keys/` |
| **Llave de API** (`.p8`) | Subir a TestFlight | [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api) | Donde tú quieras, en tu Mac |
| **Key ID**, **Issuer ID** y **Team ID** | Decir de quién es esa llave y con qué equipo se firma. No son secretos | App Store Connect y [Apple Developer](https://developer.apple.com/account) | `~/.fastlane-gui/accounts.json`, en tu Mac |

Una misma cuenta sirve para todas tus apps: se guarda una vez, en **Ajustes → Cuentas de las tiendas**.

**Configurar** te lleva por estos pasos uno por uno, con el enlace a cada página, y recuerda en cuál ibas. Al guardar una
cuenta le pregunta a la tienda si entra a esa app, y dice qué falta. En una terminal, `fastlane-gui accounts steps google`
y `fastlane-gui accounts check mi-app`.

<details>
<summary><b>Google Play, paso a paso</b></summary>

1. En [Google Cloud](https://console.cloud.google.com), crea un proyecto o usa uno que ya tengas, y activa la **Google
   Play Android Developer API**.
2. En **IAM y administración → Cuentas de servicio**, crea una. No le des ningún rol: sus permisos se dan en Play
   Console.
3. En esa cuenta, **Claves → Agregar clave → JSON**. Se descarga un archivo: guárdalo fuera de cualquier repositorio, por
   ejemplo en `~/llaves/`, con `chmod 600`.
4. En [Play Console](https://play.google.com/console), **Usuarios y permisos → Invitar a usuarios nuevos**, con el correo
   de la cuenta de servicio, que el panel te enseña con un botón para copiarlo. Dale solo las apps que va a publicar, y
   solo el permiso **Lanzar apps para segmentos de prueba**: con ese no puede publicar en producción. Para llevar
   versiones ahí desde el panel, también necesita **Lanzar a producción, excluir dispositivos y usar la firma de apps de
   Play**, y para cambiar su ficha en la tienda, **Administrar la presencia en Play Store**.
5. **La primera versión de una app nueva se sube a mano** en Play Console. Hasta entonces la API no la conoce.

Para comprobarlo, corre **Qué hay en Google Play** en la app: no cambia nada.

</details>

<details>
<summary><b>La firma de Android, paso a paso</b></summary>

Es la *llave de subida*: con ella Google comprueba que el bundle es tuyo. Si la app ya está en Google Play, tiene que ser
la misma de siempre.

El panel la lee de un `key.properties`, el mismo archivo que usan las guías de Flutter y de Android:

```properties
storeFile=/Users/tu-usuario/llaves/mi-app/upload-keystore.jks
storePassword=…
keyAlias=upload
keyPassword=…
```

- Si tu proyecto ya tiene uno en `android/`, el panel lo encuentra.
- Si la app es nueva, **Crear una llave nueva** la hace por ti con una contraseña al azar, en
  `~/.fastlane-gui/keys/<paquete>/`.

**Guarda la llave y su `key.properties` en tu gestor de contraseñas.** Si los pierdes, tienes que pedirle a Google que te
cambie la llave de subida.

La contraseña llega a Gradle por el entorno: no sale en la salida ni en la lista de procesos.

</details>

<details>
<summary><b>App Store Connect, paso a paso</b></summary>

1. En [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api), **Usuarios y acceso → Integraciones
   → App Store Connect API**, crea una llave de equipo con el rol **App Manager**.
2. Descarga el `.p8`. **Apple solo lo deja bajar una vez**: guárdalo en tu Mac, fuera de cualquier repositorio, y en tu
   gestor de contraseñas.
3. Anota el **Key ID**, que está junto a la llave, y el **Issuer ID**, arriba en esa misma página.
4. El **Team ID** está en [developer.apple.com](https://developer.apple.com/account) → Membership.
5. La app tiene que existir en App Store Connect, con su bundle ID.

Quien firma es tu cuenta de Apple, abierta en Xcode → Settings → Accounts. La llave es para subir, para saber qué número
de build sigue y para la App Store. Para registrar un iPhone, Apple puede pedir una llave con el rol **Admin**.

</details>

<details>
<summary><b>Los del panel</b></summary>

| Secreto | Para qué | De dónde sale | Dónde queda |
| --- | --- | --- | --- |
| **Contraseña del panel** | Entrar desde el teléfono u otra computadora | La creas tú, en **Ajustes** o con `fastlane-gui password` | En la base, solo como huella: scrypt, con su sal, 32MB y tres vueltas |
| **Token de la Mac** | Que solo tu Mac pueda tomar trabajos | Lo inventa `install.sh` | `~/.fastlane-gui/config.json`, y en la base solo su huella |
| **Tu llave de ssh** | Llegar al server, si usas uno | La que ya usas | `~/.ssh`, donde siempre |

Los `.env` de tus proyectos se quedan donde están. El agente los lee en tu Mac, solo para [tapar sus
valores](#seguridad) en la salida.

</details>

## Desde el teléfono

Desde él ves cómo va un build y por qué falló, publicas, das permiso a lo que llega a todos y escribes las novedades. Al
principio el panel solo le responde a tu Mac. Un comando lo abre:

```bash
fastlane-gui phone        # lo abre a tu red, pide una contraseña y enseña un código para la cámara
fastlane-gui phone off    # vuelve a entrar solo tu Mac
```

Te pregunta antes de abrir nada. **Ajustes → Desde el teléfono** enseña el mismo código, o lo que falta todavía.

- El teléfono tiene que estar en la misma red. Para entrar desde fuera, usa una VPN o [un nombre
  tuyo](docs/homelab.es.md#tu-propio-dominio-con-https).
- Si el panel vive en Docker y no puede saber la dirección de su server, dila una vez: `fastlane-gui phone --host
  192.168.1.20`.
- Sin HTTPS, el navegador de un teléfono no deja que una página te avise con la pantalla apagada.
- Junto a un APK hay un código que lo descarga en un teléfono Android. Desde una terminal: `fastlane-gui files <id> --qr`.
  Sirve 10 minutos, para quien lo tenga.

## Solo con comandos

Todo lo que hace la página es también un comando: agregar apps, cambiarlas, compilar, publicar y bajar los archivos.

```bash
fastlane-gui inspect ~/dev/mi-app              # qué es un proyecto y qué podría hacer
fastlane-gui add ~/dev/mi-app                  # con lo que funcione en esta Mac; --actions dice cuáles
fastlane-gui actions mi-app                    # lo que puede hacer, y con qué datos
fastlane-gui notes mi-app --collect            # las novedades desde la versión que tiene la gente
fastlane-gui run mi-app android-build --format apk --flavor staging --branch main
fastlane-gui run mi-app google-play --track internal
fastlane-gui stores mi-app                     # dónde está cada versión, y qué sigue
fastlane-gui listing mi-app                    # su ficha en cada tienda, y lo que está sin publicar
fastlane-gui files last ~/Desktop              # baja el archivo que dejó
fastlane-gui help
```

`run` sigue el trabajo hasta que termina, y sale con 0 solo si salió bien. Con `--json` cada respuesta sale como JSON,
también los errores. Con `--for 90` lo sigue solo 90 segundos, para quien no puede esperar lo que tarda una compilación.

Si no vas a abrir la página, instálalo sin ella:

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash -s -- --headless
```

No hay puerto ni servicio: el comando arranca lo que necesita, y tras media hora sin nada que hacer se cierra. También
funciona donde no hay systemd, como un contenedor o un runner de CI. `./install.sh --page` trae la página de vuelta.

Lo que llega a todo el mundo sigue necesitando el sí de una persona, en la página o en el teclado: `fastlane-gui approve`,
que enseña lo mismo que la página antes de preguntar.

Para actualizarlo todo, `fastlane-gui update`. Para quitarlo, `./install.sh --uninstall`: deja tus datos en
`~/.fastlane-gui`.

## Seguridad

Un panel que lanza comandos en tu Mac merece cuidado. Así está hecho:

- **Tus llaves no salen de la Mac.** El panel recibe nombres y rutas. Además, el agente tapa con asteriscos los valores de
  tus `.env` y las contraseñas de tu firma en la salida, antes de mandarla. Es una red para accidentes: un programa que
  quiera disfrazar un valor todavía puede.
- **El panel no puede mandar comandos.** Pide acciones por su nombre, y el comando de cada una está en tu Mac. Desde la
  web solo se agrega lo que tu proyecto ya tiene o lo que tú permites en la pantalla de la Mac, que te enseña cada comando
  entero antes de aceptarlo.
- **Agregar una app no corre nada de ella.** Solo lee sus archivos, aparte y con un límite de tiempo y de memoria. De su
  git, hasta que lances algo, solo lee el historial, sin los programas que su configuración podría arrancar.
- **Las ramas del servidor se permiten una vez por app**, en la pantalla de la Mac: quien pueda subir a ese repositorio
  decide qué hace su código al compilarse.
- **La IA solo recibe aquello por lo que le preguntas**, con la cuenta que tienes abierta en tu Mac: los mensajes de tus
  commits, para redactar las novedades, o el nombre de la app, el comando, el error y el final de la salida, para explicar
  un fallo. Trabaja en una carpeta vacía y sin sus herramientas, así que un commit o una salida que intente darle órdenes
  solo puede acabar en un texto, y ese texto no corre nada. Con los commits se probó con los Claude Code, Codex y Gemini
  CLI de verdad y un modelo que obedecía lo que pidiera un commit malicioso: ninguno pudo correr un comando ni leer un
  archivo.
- **Lo que se puede instalar es una lista cerrada.** El panel puede pedir Java o CocoaPods por su nombre, nunca un paquete
  que él elija, y nadie acepta por ti las licencias del SDK de Android.
- **Empieza cerrado a la red.** Solo le responde a tu Mac, hasta que lo abras con `fastlane-gui phone` o lo instales con
  `--lan`.
- **Lo que llega a todo el mundo siempre necesita a una persona.** Una acción marcada para todos que se pida con un comando
  espera tu sí, en la página o en el teclado. El sí es al código que tenías delante, o a la versión de la tienda: justo
  antes de empezar, tu Mac vuelve a mirar, y con otro commit, otros archivos sin commit u otra versión allí, espera otro
  sí. Solo una persona le quita esa marca a una acción. Es un freno contra descuidos, no contra quien ya controle tu Mac.
- **La Mac se conecta de adentro hacia afuera**, por ssh, y no abre ningún puerto a la red. El agente y el comando hablan
  con el panel por un archivo que solo tú puedes abrir.
- **Las sesiones** van en un encabezado y no en una cookie, porque las cookies se comparten entre todos los puertos de una
  dirección. Se cierran tras 90 días sin uso, y cinco contraseñas malas seguidas hacen esperar.

Lo que tienes que saber:

- **En tu red va sin HTTPS.** Entre la Mac y el server todo va por ssh, pero lo que abre el teléfono viaja sin cifrar por
  el wifi, a menos que le pongas delante [un proxy inverso](docs/homelab.es.md#tu-propio-dominio-con-https). **No lo abras
  a Internet:** para entrar desde fuera usa una VPN.
- **El server es de confianza.** Quien pueda correr programas ahí con tu usuario puede lanzar las acciones que ya existen,
  aunque no inventar otras ni leer tus llaves.
- **Si compartes tu Mac con otras cuentas**, una de ellas podría ocupar el puerto del panel mientras está apagado y
  enseñarte una página falsa. El token de la Mac no le llega, pero la sesión que guarda tu navegador sí.

¿Encontraste un problema? Repórtalo en privado, en **Security → Report a vulnerability**.

## Probarlo sin publicar nada

```bash
DEMO_LANGUAGE=es npm run demo
```

Abre [localhost:4971](http://localhost:4971) con las apps inventadas de las capturas. La contraseña es `demo demo demo`.
Nada se compila, se publica ni se instala: un fastlane de mentira imprime lo que imprimiría el de verdad.

## Cómo está hecho

- **[`server/`](server)**: el panel, su API, la cola y la base.
- **[`agent/`](agent)**: lo que corre en la Mac. Toma trabajos de la cola, los lanza y manda la salida y los archivos.
- **[`recipes/`](recipes/fastlane/Fastfile)**: las lanes detrás de las acciones listas para usar.
- **[`cli/`](cli)**: el comando de la terminal.
- **[`web/`](web)**: la página, sin framework ni compilación.
- **[`shared/`](shared)**: lo que usan todos, como el formato de una app y los textos en los dos idiomas.

Cada app es un archivo JSON en tu Mac que también puedes editar a mano, y el agente le puede pasar su trabajo a una cola
tuya: **[el archivo de una app y la configuración](docs/reference.es.md)**.

`npm test` levanta un panel y un agente de verdad, y repite los ataques que se encontraron al [revisar su
seguridad](test/security.test.mjs). Las contribuciones son bienvenidas: [PRODUCT.md](PRODUCT.md) dice para quién es y qué
no se puede romper, y [AGENTS.md](AGENTS.md#working-on-the-code) tiene las reglas del código, también para personas.

## Qué está probado

- **Compilaciones de verdad de cada tipo**, varias desde otra rama:

  | | APK y AAB firmados | App para el simulador |
  | --- | :-: | :-: |
  | Expo | ✓ | ✓ |
  | React Native sin Expo | ✓ | ✓ |
  | Flutter, con flavors | ✓ | |
  | Capacitor | ✓ | ✓ |
  | Kotlin, con flavors y tipos de build | ✓ | |
  | Swift, con XcodeGen o con CocoaPods | | ✓ |

- **Google Play**, con una app de Expo de verdad: se compiló, se firmó y se subió, y Google Play la aceptó en su modo de
  validación, que revisa todo sin publicar.
- **La ficha de una app en cada tienda**, con el fastlane de verdad contra tiendas inventadas: textos, capturas, un idioma
  nuevo y las formas en que una tienda dice que no.
- **La instalación** en macOS, en un server con systemd, en un server con Docker y sin Node, y todo en un solo Linux, que
  además compiló y firmó una app de Android.
- **Solo con comandos**, como lo haría una IA: en un contenedor sin systemd se instaló, se agregó la app con una llave
  nueva, se compiló y se firmó otra rama, y salieron el APK y el AAB.
- **Desde dónde se cuentan los cambios**, con el historial de dos apps de verdad, una con 34 builds y sus versiones
  etiquetadas: encontró el commit de cada versión que tenía la gente.
- **La página** en Chrome, desde 320px de ancho hasta una computadora, con el dedo y con el teclado, y sus pantallas
  principales en Safari en un iPhone simulado.
- Las pruebas pasan en Linux y en macOS, con Node 24 y 26.

**Sin probar todavía con algo real:**

- Una IA redactando el texto de principio a fin. Claude Code, Codex y Gemini CLI aceptan la petición tal como se les
  manda, pero donde se probó ninguno tenía sesión abierta.
- TestFlight y el IPA firmado, que piden una cuenta de Apple de pago.
- Llevar una versión a todo el mundo, cambiar su ficha en la tienda, y dónde está cada versión. El fastlane de verdad
  corrió contra tiendas imitadas con la documentación de Google y de Apple.
- Una IA explicando un fallo, y el código de un APK con un teléfono de verdad.
- Kotlin Multiplatform, Tuist y Carthage, que sí reconoce.
- Instalar el SDK de Android con `doctor --fix`.

Si pruebas algo que no está aquí, cuéntame cómo te fue en un [issue](https://github.com/powky/fastlane-gui/issues).

## Licencia

[MIT](LICENSE). fastlane-gui no es parte de fastlane ni está afiliado a sus autores, a Google ni a Apple.
