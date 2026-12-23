// The help of the command, in each language.

export const HELP = {
  en: `fastlane-gui: build and publish your apps from the terminal or from the panel.

See and run
  fastlane-gui                          the Mac, what is running and your apps
  fastlane-gui open                     open the panel in the browser, already signed in
  fastlane-gui actions <app>            what an app can do, and the inputs of each thing
  fastlane-gui run <app> <action>       run it and follow it to the end; its inputs go as options:
                                          fastlane-gui run my-app android-build --format apk --flavor staging --branch main
        --detach                          run it and come back right away
        --log                             show all the output, not only the steps
  fastlane-gui follow <id>              follow one that is already going
  fastlane-gui logs <id> [lines]        the end of its output (80 lines)
  fastlane-gui history [app]            the latest that ended
  fastlane-gui files <id> [folder]      download the APK, the AAB or the IPA it left
  fastlane-gui cancel <id>              cancel it, or take it out of the queue

Set up
  fastlane-gui doctor [--fix]           what your apps need to build, and installing what is missing
        --only <a,b>   --yes              only those, and without asking
        --android-licenses=accepted       you already accepted the licenses of the Android SDK
  fastlane-gui projects                 the projects of this machine that can be added
        projects add|remove <folder>      where it looks for them; at first, ~/dev
  fastlane-gui add <folder>             add an app
        --actions google-play,android-build,testflight,ios-build,ios-simulator,google-play-status
        --name, --android <package>, --ios <bundle id>, --google <account>, --apple <account>
        --signing <key.properties>|new    the Android key it already has, or a new one
  fastlane-gui accounts                 the store accounts; to add one:
        accounts add google --name <name> --key <file.json>
        accounts add apple --name <name> --team <id> --key-id <id> --issuer-id <id> --key <file.p8>
        accounts remove google|apple <id>
  fastlane-gui addons <app> [on|off <add-on>]   ways to build faster: ccache, caches of Gradle and Xcode…
  fastlane-gui branches <app> [--fetch]         the branches it can build
  fastlane-gui allow                    answer from here what the panel is asking on this machine
  fastlane-gui language [en|es]         the language of this command and of the output

Keep it up
  fastlane-gui agent [status|restart|stop|start|logs]   the program that builds on this machine
  fastlane-gui update                   bring the latest version and install it
  fastlane-gui clean                    delete the copies of other branches, which can weigh gigabytes
  fastlane-gui reset-password           forget the password of the panel, to create another one
  fastlane-gui help ai                  the guide for an AI that builds and publishes for you

With --json the answer comes as JSON. What reaches everyone doesn't go out from here: it waits for your click in the panel.
It ends with 0 when it went well, 1 when it failed, 2 when something was written wrong, 3 when it waits for your permission, 75 without a
connection to the panel, and 130 when it was cancelled or you stopped following it.`,
  es: `fastlane-gui: compila y publica tus apps desde la terminal o desde el panel.

Ver y correr
  fastlane-gui                          la Mac, lo que está corriendo y tus apps
  fastlane-gui open                     abre el panel en el navegador, ya con tu sesión
  fastlane-gui actions <app>            lo que puede hacer una app y los datos que lleva cada cosa
  fastlane-gui run <app> <action>       lo lanza y lo sigue hasta que termina; sus datos van como opciones:
                                          fastlane-gui run mi-app android-build --format apk --flavor staging --branch main
        --detach                          lo lanza y vuelve enseguida
        --log                             enseña toda la salida, no solo los pasos
  fastlane-gui follow <id>              sigue uno que ya está en marcha
  fastlane-gui logs <id> [líneas]       el final de su salida (80 líneas)
  fastlane-gui history [app]            lo último que terminó
  fastlane-gui files <id> [carpeta]     baja el APK, el AAB o el IPA que dejó
  fastlane-gui cancel <id>              lo cancela o lo saca de la cola

Preparar
  fastlane-gui doctor [--fix]           lo que tus apps necesitan para compilar, e instalar lo que falte
        --only <a,b>   --yes              solo esos, y sin preguntar
        --android-licenses=accepted       ya aceptaste las licencias del SDK de Android
  fastlane-gui projects                 los proyectos de esta máquina que se pueden agregar
        projects add|remove <carpeta>     dónde los busca; al principio, en ~/dev
  fastlane-gui add <carpeta>            agrega una app
        --actions google-play,android-build,testflight,ios-build,ios-simulator,google-play-status
        --name, --android <paquete>, --ios <bundle id>, --google <cuenta>, --apple <cuenta>
        --signing <key.properties>|new    la llave de Android que ya tiene, o una nueva
  fastlane-gui accounts                 las cuentas de las tiendas; para agregar una:
        accounts add google --name <nombre> --key <archivo.json>
        accounts add apple --name <nombre> --team <id> --key-id <id> --issuer-id <id> --key <archivo.p8>
        accounts remove google|apple <id>
  fastlane-gui addons <app> [on|off <acelerador>]   formas de compilar más rápido: ccache, cachés de Gradle y de Xcode…
  fastlane-gui branches <app> [--fetch]             las ramas que puede compilar
  fastlane-gui allow                    contesta desde aquí lo que el panel pregunta en esta máquina
  fastlane-gui language [en|es]         el idioma de este comando y de la salida

Mantenerlo
  fastlane-gui agent [status|restart|stop|start|logs]   el programa que compila en esta máquina
  fastlane-gui update                   trae la última versión y la instala
  fastlane-gui clean                    borra las copias de otras ramas, que pueden pesar gigabytes
  fastlane-gui reset-password           olvida la contraseña del panel, para crear otra
  fastlane-gui help ai                  la guía para una IA que compile y publique por ti

Con --json, la respuesta sale como JSON. Lo que llega a todo el mundo no sale desde aquí: espera tu clic en el panel.
Termina con 0 si salió bien, 1 si falló, 2 si algo está mal escrito, 3 si espera tu permiso, 75 si no hay conexión con el panel
y 130 si se canceló o dejaste de seguirlo.`,
};
