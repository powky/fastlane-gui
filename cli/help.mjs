// The help of the command, in each language.

export const HELP = {
  en: `fastlane-gui: build, sign and publish your apps. Everything the page does is also a command.

See and run
  fastlane-gui                          what is running and your apps
  fastlane-gui actions <app>            what an app can do, and the inputs of each thing
  fastlane-gui run <app> <action>       run it and follow it to the end; its inputs go as options:
                                          fastlane-gui run my-app android-build --format apk --flavor staging --branch main
                                          what you don't say is as the last time, and the code is your folder as it is
        --for <seconds>                   follow it only for that long; it goes on, and this ends with 4
        --detach                          run it and come back right away
        --log                             show all the output, not only the steps
  fastlane-gui follow <id> [--for <seconds>]   follow one that is already going
  fastlane-gui again <id>               run it again as it was asked; what you add changes only that
  fastlane-gui approve <id>             read what goes out in one that reaches everyone, and say yes to it
  fastlane-gui auto-approve [<app>|all on|off]   which apps do it without waiting for that yes; at first, none
  fastlane-gui cancel <id>              cancel it, or take it out of the queue
  fastlane-gui logs <id> [lines]        the end of its output (80 lines)
  fastlane-gui files <id> [folder]      download the APK, the AAB or the IPA it left
        --qr                              a code for the camera of a phone, which downloads it there
  fastlane-gui explain <id>             why it failed and what to do; what isn't known, it asks your AI
        --again                           ask your AI, also when there is an answer already
        --prompt                          ask nobody: the text to paste it to another AI
  fastlane-gui history [app]            the latest that ended
Instead of an id, "last" is the last one.

Where each version is
  fastlane-gui stores <app>             ask its stores: what testers have, what is in review, what people have, and what comes next
        --platform android|ios            only one of them
        --kept                            what they said the last time, without asking again

What's new in a version
  fastlane-gui notes <app>              what its store says of the version that goes out next
        --collect                         write it from the commits, since the version that people have, with your AI
        --list                            the same, as the list of those commits
        --changes                         only look: from which version they count, and which ones they are
        --set "…"                         write it yourself; --set - reads it from the input. --undo brings back the one before
        --platform android|ios            one store, when it goes to both
        --branch <name>                   the code it goes out from
        --since <version>|<commit>|start  from where to count, if it isn't what people have
        --language <es>                   the language to write it in; usually, the one that the store already has
  fastlane-gui ai [claude|codex|gemini|none]   the AI that writes them; --command "…" is one of your own

The page of the app in each store
  fastlane-gui listing <app>            its texts and its screenshots, and what isn't published yet
        --set <field>="…"                 change one, as many times as you need; --set title=- reads it from the input,
                                          and --set icon=icon.png or phoneScreenshots=1.png,2.png takes pictures
        --undo <field>  --keep <field>    go back to what the store has, or keep yours when somebody changed it there
        --language <es-419>               in which language; one that the store doesn't have yet is added
        --platform android|ios            one store, when it goes to both
        --export <folder>                 leave it in files, in the folders of fastlane, to work on them
        --import <folder>                 take what changed in them; what isn't in the folder stays as it is
        --discard                         forget what isn't published
        --reread                          read the store again; it does by itself when it was over an hour ago
  fastlane-gui run <app> google-play-listing    publish it, or app-store-listing; it waits for a person's yes

The apps
  fastlane-gui projects                 the projects of this machine that can be added
        projects add|remove <folder>      where it looks for them; at first, ~/dev
  fastlane-gui inspect <folder>         what a project is and what it could do, before adding it
  fastlane-gui add <folder>             add an app: what it is comes from its folder
        --actions <a,b>                   ready-made ones, and the lanes and scripts of the project:
                                          google-play, android-build, testflight, ios-build, ios-simulator, google-play-status,
                                          google-play-production, google-play-rollout, app-store-review, app-store-release,
                                          apple-device, google-play-listing, app-store-listing
        --command "…" --label "…"         a command of your own, which this machine asks about; with --group and --audience
        --name, --android <package>, --ios <bundle id>, --google <account>, --apple <account>
        --signing <key.properties>|new    the Android key it already has, or a new one
  fastlane-gui edit <app>               change it: any of the options above, and
        --add <a,b>  --remove <a,b>       its actions
        --hide <a,b>  --show <a,b>        which ones are in sight
        --flavor, --build-type, --scheme, --configuration   the usual answer
        --reread                          its identifiers and its icon, again from its folder
  fastlane-gui edit <app> <action>      --label, --description, --group, --audience nobody|testers|everyone
  fastlane-gui remove <app>             take it out; its folder isn't touched
  fastlane-gui branches <app> [--fetch]         the branches it can build
  fastlane-gui addons <app> [on|off <add-on>]   ways to build faster: ccache, caches of Gradle and Xcode…

Set up
  fastlane-gui doctor [--fix]           what your apps need to build, and installing what is missing
        --only <a,b>   --yes              only those, and without asking
        --android-licenses=accepted       you already accepted the licenses of the Android SDK
  fastlane-gui accounts                 the store accounts; to add one:
        accounts add google --name <name> --key <file.json>
        accounts add apple --name <name> --team <id> --key-id <id> --issuer-id <id> --key <file.p8>
        accounts remove google|apple <id>
        accounts steps google|apple|signing   how to get each one, step by step, with its links
        accounts check <app>              whether what it publishes with gets into its stores; it changes nothing
  fastlane-gui iphones                  the iPhones and iPads that this Mac knows, with the UDID to register each one
  fastlane-gui allow                    answer from here what it asks on this machine
  fastlane-gui language [en|es]         the language of this command and of the output

The page
  fastlane-gui open                     open it in the browser; the first time, it is where you create its password
  fastlane-gui password                 change the password, without the one of before
        reset-password                    start over: nothing of what there was gets in any more
  fastlane-gui access                   what gets into the page: the password, the passkeys, the second step, the recovery code
        access recovery                   another recovery code, which creates a password when you forget yours
        access second-step off            the password is enough again; it is turned on in the page
        access passkeys remove <n>|all    take one out; they are made in the page
        access ask-after 1h|1d|30d|90d    after how long without using it a device signs in again
  fastlane-gui devices [close <id>|all] who is signed in
  fastlane-gui phone                    open it from a phone: it opens it to your network, and shows a code for its camera
        phone off                         only this machine gets in again
        --host <address>                  its address, when it can't be found out: a server with Docker, or a name of yours
  fastlane-gui remote                   get in from anywhere, with HTTPS: how it is, and choosing how
        remote tailscale                  only your devices, with the Tailscale app; --public, any browser
        remote domain <name>              with a domain of yours and a certificate of Let's Encrypt; it says what to write in your
                                          DNS and in your router, and waits for it
              --cloudflare                  by a tunnel, without opening ports, if your domain is in Cloudflare
              --proxy                       you have a proxy already
        remote off                        close it, and take down what it left running

Keep it up
  fastlane-gui agent [status|restart|stop|start|logs]   the program that builds on this machine
  fastlane-gui update                   bring the latest version and install it
  fastlane-gui clean                    delete the copies of other branches, which can weigh gigabytes
  fastlane-gui help ai                  the guide for an AI that builds and publishes for you

With --json every answer comes as JSON, mistakes too. It ends with:
  0  it went well              3   it waits for a person's yes     75   there is no connection with the panel
  1  it failed                 4   it is still going (--for)       130  it was cancelled, or you stopped following it
  2  something is written wrong`,
  es: `fastlane-gui: compila, firma y publica tus apps. Todo lo que hace la página es también un comando.

Ver y correr
  fastlane-gui                          lo que está corriendo y tus apps
  fastlane-gui actions <app>            lo que puede hacer una app y los datos que lleva cada cosa
  fastlane-gui run <app> <acción>       lo lanza y lo sigue hasta que termina; sus datos van como opciones:
                                          fastlane-gui run mi-app android-build --format apk --flavor staging --branch main
                                          lo que no digas va como la última vez, y el código es tu carpeta como está
        --for <segundos>                  lo sigue solo ese rato; él continúa, y esto termina con 4
        --detach                          lo lanza y vuelve enseguida
        --log                             enseña toda la salida, no solo los pasos
  fastlane-gui follow <id> [--for <segundos>]   sigue uno que ya está en marcha
  fastlane-gui again <id>               lo corre otra vez como se pidió; lo que agregues cambia solo eso
  fastlane-gui approve <id>             lee qué sale en uno que les llega a todos, y le da el sí
  fastlane-gui auto-approve [<app>|all on|off]   qué apps lo hacen sin esperar ese sí; al principio, ninguna
  fastlane-gui cancel <id>              lo cancela o lo saca de la cola
  fastlane-gui logs <id> [líneas]       el final de su salida (80 líneas)
  fastlane-gui files <id> [carpeta]     baja el APK, el AAB o el IPA que dejó
        --qr                              un código para la cámara de un teléfono, que lo descarga ahí
  fastlane-gui explain <id>             por qué falló y qué hacer; lo que no se conoce se lo pregunta a tu IA
        --again                           pregúntale a tu IA, aunque ya haya una respuesta
        --prompt                          sin preguntarle a nadie: el texto para pegárselo a otra IA
  fastlane-gui history [app]            lo último que terminó
En vez de un id, "last" es el último.

Dónde va cada versión
  fastlane-gui stores <app>             les pregunta a sus tiendas: qué tienen los testers, qué está en revisión, qué tiene la gente y qué sigue
        --platform android|ios            solo una de las dos
        --kept                            lo que dijeron la última vez, sin volver a preguntar

Las novedades de una versión
  fastlane-gui notes <app>              lo que dirá la tienda de la próxima versión que sale
        --collect                         las redacta tu IA con los commits, desde la versión que tiene la gente
        --list                            lo mismo, como la lista de esos commits
        --changes                         solo mirar: desde qué versión se cuenta y cuáles son
        --set "…"                         escribirlas tú; --set - las lee de la entrada. --undo trae las de antes
        --platform android|ios            una sola tienda, cuando va a las dos
        --branch <nombre>                 el código del que sale
        --since <versión>|<commit>|start  desde dónde contar, si no es lo que tiene la gente
        --language <es>                   el idioma en que se redactan; normalmente, el que ya tiene la tienda
  fastlane-gui ai [claude|codex|gemini|none]   la IA que las redacta; --command "…" es una tuya

La página de la app en cada tienda
  fastlane-gui listing <app>            sus textos y sus capturas, y lo que está sin publicar
        --set <campo>="…"                 cambia uno, tantas veces como haga falta; --set title=- lo lee de la entrada,
                                          y --set icon=icon.png o phoneScreenshots=1.png,2.png lleva imágenes
        --undo <campo>  --keep <campo>    vuelve a lo que tiene la tienda, o deja lo tuyo si alguien lo cambió allí
        --language <es-419>               en qué idioma; uno que la tienda todavía no tiene se agrega
        --platform android|ios            una sola tienda, cuando va a las dos
        --export <carpeta>                la deja en archivos, en las carpetas de fastlane, para trabajar en ellos
        --import <carpeta>                toma lo que cambió en ellos; lo que no está en la carpeta se queda igual
        --discard                         olvida lo que está sin publicar
        --reread                          vuelve a leer la tienda; lo hace solo si pasó más de una hora
  fastlane-gui run <app> google-play-listing    la publica, o app-store-listing; espera el sí de una persona

Las apps
  fastlane-gui projects                 los proyectos de esta máquina que se pueden agregar
        projects add|remove <carpeta>     dónde los busca; al principio, en ~/dev
  fastlane-gui inspect <carpeta>        qué es un proyecto y qué podría hacer, antes de agregarlo
  fastlane-gui add <carpeta>            agrega una app: lo que es sale de su carpeta
        --actions <a,b>                   las listas para usar, y las lanes y los scripts del proyecto:
                                          google-play, android-build, testflight, ios-build, ios-simulator, google-play-status,
                                          google-play-production, google-play-rollout, app-store-review, app-store-release,
                                          apple-device, google-play-listing, app-store-listing
        --command "…" --label "…"         un comando tuyo, por el que esta máquina pregunta; con --group y --audience
        --name, --android <paquete>, --ios <bundle id>, --google <cuenta>, --apple <cuenta>
        --signing <key.properties>|new    la llave de Android que ya tiene, o una nueva
  fastlane-gui edit <app>               la cambia: cualquiera de las opciones de arriba, y
        --add <a,b>  --remove <a,b>       sus acciones
        --hide <a,b>  --show <a,b>        cuáles están a la vista
        --flavor, --build-type, --scheme, --configuration   la respuesta de siempre
        --reread                          sus identificadores y su icono, otra vez de su carpeta
  fastlane-gui edit <app> <acción>      --label, --description, --group, --audience nobody|testers|everyone
  fastlane-gui remove <app>             la quita; su carpeta no se toca
  fastlane-gui branches <app> [--fetch]             las ramas que puede compilar
  fastlane-gui addons <app> [on|off <acelerador>]   formas de compilar más rápido: ccache, cachés de Gradle y de Xcode…

Preparar
  fastlane-gui doctor [--fix]           lo que tus apps necesitan para compilar, e instalar lo que falte
        --only <a,b>   --yes              solo esos, y sin preguntar
        --android-licenses=accepted       ya aceptaste las licencias del SDK de Android
  fastlane-gui accounts                 las cuentas de las tiendas; para agregar una:
        accounts add google --name <nombre> --key <archivo.json>
        accounts add apple --name <nombre> --team <id> --key-id <id> --issuer-id <id> --key <archivo.p8>
        accounts remove google|apple <id>
        accounts steps google|apple|signing   cómo conseguir cada una, paso a paso, con sus enlaces
        accounts check <app>              si con lo que publica entra a sus tiendas; no cambia nada
  fastlane-gui iphones                  los iPhone y iPad que conoce esta Mac, con el UDID para registrar cada uno
  fastlane-gui allow                    contesta desde aquí lo que pregunta en esta máquina
  fastlane-gui language [en|es]         el idioma de este comando y de la salida

La página
  fastlane-gui open                     la abre en el navegador; la primera vez, ahí creas su contraseña
  fastlane-gui password                 cambia la contraseña, sin pedir la de antes
        reset-password                    empieza de cero: con lo que había ya no entra nadie
  fastlane-gui access                   qué abre la página: la contraseña, las llaves de acceso, el segundo paso, el código de recuperación
        access recovery                   otro código de recuperación, con el que creas una contraseña si olvidas la tuya
        access second-step off            vuelve a bastar con la contraseña; se activa en la página
        access passkeys remove <n>|all    quita una llave de acceso; se crean en la página
        access ask-after 1h|1d|30d|90d    después de cuánto sin usarlo un aparato vuelve a entrar
  fastlane-gui devices [close <id>|all] quién está dentro
  fastlane-gui phone                    ábrela desde un teléfono: la abre a tu red y muestra un código para su cámara
        phone off                         vuelve a entrar solo esta máquina
        --host <dirección>                su dirección, cuando no se puede averiguar: un server con Docker, o un nombre tuyo
  fastlane-gui remote                   entra desde cualquier parte, con HTTPS: cómo está, y elegir cómo
        remote tailscale                  solo tus aparatos, con la app de Tailscale; --public, cualquier navegador
        remote domain <nombre>            con un dominio tuyo y un certificado de Let's Encrypt; te dice qué escribir en tu DNS y
                                          en tu router, y espera a que esté
              --cloudflare                  por un túnel, sin abrir puertos, si tu dominio está en Cloudflare
              --proxy                       ya tienes un proxy
        remote off                        lo cierra, y quita lo que dejó corriendo

Mantenerlo
  fastlane-gui agent [status|restart|stop|start|logs]   el programa que compila en esta máquina
  fastlane-gui update                   trae la última versión y la instala
  fastlane-gui clean                    borra las copias de otras ramas, que pueden pesar gigabytes
  fastlane-gui help ai                  la guía para una IA que compile y publique por ti

Con --json, cada respuesta sale como JSON, también los errores. Termina con:
  0  salió bien                3   espera el sí de una persona     75   no hay conexión con el panel
  1  falló                     4   sigue en marcha (--for)         130  se canceló, o dejaste de seguirlo
  2  algo está mal escrito`,
};
