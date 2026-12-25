<p align="right"><a href="reference.md">English</a> · <b>Español</b></p>

# El archivo de una app y la configuración

Nada de esto hace falta para usar el panel, que escribe estos archivos por ti. Es para cuando quieres algo fuera de lo
común.

## El archivo de una app

Es `~/.fastlane-gui/apps/<id>.json`, en la máquina que compila. Se puede editar a mano: se lee al guardarlo, y si tiene un
error, el panel dice cuál sin perder la app.

```json
{
  "id": "mi-app",
  "name": "Mi app",
  "folder": "~/dev/mi-app",
  "icon": "assets/icon.png",
  "packages": { "android": "com.example.app", "ios": "com.example.app" },
  "versions": { "version": { "file": "app.json", "json": "expo.version" }, "android": { "last": true } },
  "setup": { "kind": "expo", "google": "mi-cuenta", "signing": "~/llaves/mi-app/key.properties" },
  "addons": { "gradle-cache": true, "ccache": false },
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

Con `"autoApprove": true`, lo que [les llega a todos](../README.es.md#dejar-que-tu-ia-vaya-sola) sale de esta app sin
esperar el sí de una persona. Lo escribe `fastlane-gui auto-approve`.

### Una acción

Con **`recipe`** es una de las listas para usar: `google-play`, `testflight`, `android-build`, `ios-build`,
`ios-simulator`, `google-play-status`, `google-play-production`, `google-play-rollout`, `app-store-review`,
`app-store-release`, `apple-device`, `google-play-listing` o `app-store-listing`. En ellas solo se cambian `label`,
`description`, `group` y `hidden`. Las demás son tuyas:

| Campo | Qué es |
| --- | --- |
| `command` | El programa y sus argumentos, cada uno por separado. No pasa por un shell. `{dato}` se cambia por lo que se elija, y si está vacío se quita el argumento entero |
| `inputs` | Lo que [pregunta antes de correr](#los-datos-que-pide) |
| `where` | `mac` va de uno en uno, para lo que compila. `mac-light` corre enseguida, para lo que tarda segundos. `auto` lo decide tu propia cola, si tienes una |
| `group` | `release`, `build`, `ota`, `versions`, `checks`, `tests` u `other` |
| `audience` | `testers` o `everyone`. Sin él, no publica nada |
| `bumps` | Los números que sube, `android` o `ios`, para enseñar la versión que sale |
| `keys` | Lo que tiene que estar en la Mac para lanzarla, de las `keys` de la app |
| `artifacts` | Los archivos que deja: `kind` y un `path` con `*` |
| `phases` | Sus pasos, como `[["Compilando", "> Task :"], …]`: un nombre, y la expresión que lo anuncia en la salida |

### Los datos que pide

| `type` | Qué es |
| --- | --- |
| `choice` | Una de sus `options`, con un `default` |
| `text` | Un texto de hasta `max` caracteres; si no lo dices, 500 |
| `notes` | Las novedades de la versión que sale. El panel las guarda por versión y [las redacta con los commits](../README.es.md#las-novedades-salen-de-tus-commits). Acepta lo que acepta su tienda: 500 caracteres en Google Play y 4000 en la App Store |

Cualquiera puede ser `required`. Cuando agregas una lane que lee `options[:notes]`, `options[:changelog]` u
`options[:release_notes]`, el panel lo ve en el `Fastfile` y le da el texto. Si cambias la lane después, **Configurar →
Volver a leerla**. A mano es así:

```json
{
  "id": "beta", "group": "release", "platform": "ios", "audience": "testers", "label": "TestFlight",
  "command": ["fastlane", "ios", "beta", "notes:{notes}"],
  "inputs": [{ "id": "notes", "type": "notes", "label": "Novedades" }]
}
```

### Lo que dice una lane o un script al terminar

Una lane o un script tuyo también puede decir cómo terminó, y la página y el comando lo ponen primero. Escribe un JSON en
el archivo que nombra `FASTLANE_GUI_RESULT`: `summary` si salió bien o `problem` si no, cada uno con su texto en `en` y en
`es`. En un `Fastfile`:

```ruby
File.write(ENV["FASTLANE_GUI_RESULT"], { summary: { en: "The screenshots are up", es: "Las capturas ya están arriba" } }.to_json) if ENV["FASTLANE_GUI_RESULT"]
```

### Los ajustes

`setup` es lo que necesitan las acciones listas para usar: el tipo de proyecto en `kind`, las cuentas en `google` y `apple`,
y el `key.properties` en `signing`. `flavor`, `buildType`, `scheme` y `configuration` son las respuestas que ya vienen
elegidas. Si un proyecto tiene flavors que el panel no puede leer, porque los crea un plugin suyo, `flavor` dice cuál se
compila.

### Las versiones

En `versions`, cada número sale de un archivo, con `json` (un camino dentro de él) o `pattern` (una expresión con un
grupo), o es el último que publicó una acción lista para usar (`"last": true`).

### Las ramas

Todo lo que compila puede tomar otra rama. Va a una copia en `~/.fastlane-gui/checkouts/<id>`, un worktree de git que se
queda de una compilación a la siguiente. De tu carpeta trae los archivos que git ignora y parecen configuración: `.env*`,
`*.properties`, `*.xcconfig`, llaves de firma, `google-services.json`, `GoogleService-Info.plist` y carpetas que se llamen
algo como `secrets`. Para cualquier otra cosa:

```json
{ "carry": ["config/private.json"], "prepare": [["npm", "run", "generate"]] }
```

- **`carry`** son más archivos que traer.
- **`prepare`** son comandos que correr antes de compilar, para un proyecto que necesita algo fuera de lo común.

`fastlane-gui clean` borra las copias, que pueden pesar gigabytes.

## La configuración de la máquina

Está en `~/.fastlane-gui/config.json`. Tiene el token de la máquina, así que no la compartas. El agente la lee al
arrancar: `fastlane-gui agent restart`.

| Campo | Qué es |
| --- | --- |
| `remote` | La entrada desde cualquier parte que está abierta. La escribe `fastlane-gui remote`: no la cambies a mano |
| `language` | `en` o `es`. También `fastlane-gui language es` |
| `projects` | Las carpetas donde busca proyectos. También `fastlane-gui projects add ~/code` |
| `server`, `jump`, `port`, `lan`, `hosts`, `docker`, `headless` | Lo que le dijiste a `install.sh` |
| `ai`, `aiCommand` | La IA que redacta las novedades: `claude`, `codex`, `gemini`, `none`, u `own` con un comando tuyo, que lee la petición de su entrada y escribe el texto. También `fastlane-gui ai` |
| `reconnect` | Un comando que abre el camino al server cuando no se llega, como `["tailscale", "up"]` |
| `queue` | Tu propia cola |

### Sin la página

Con `--headless` nada se queda corriendo porque sí. El primer comando arranca un programa de fondo, que lleva la cola, la
base y las compilaciones, y solo contesta en un archivo de `~/.fastlane-gui` que nadie más puede abrir. Tras media hora sin
nada que hacer se cierra, y el próximo comando lo arranca otra vez. Una compilación no lo necesita para seguir.

Las compilaciones reciben el entorno del comando que lo arrancó. Si después cambias una variable de tu terminal o de tu
runner de CI, `fastlane-gui agent restart`.

### Tu propia cola

Si ya tienes algo que reparte el trabajo pesado de tu Mac, o que lo manda a otra computadora, el agente puede pasar por
ahí:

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

`waiting` y `running` son cómo anuncia tu cola la espera y el arranque. El panel lo enseña, y no cuenta ese rato como
compilación.

## Datos y copias

- **El panel** guarda su base, los archivos de los últimos 4 trabajos de cada app que dejaron alguno, y 14 copias diarias.
  En un server están en `~/.local/share/fastlane-gui`; en una Mac, en `~/.fastlane-gui/panel`. Las imágenes que esperan a
  publicarse están en `pictures/`, junto a la base, y no van en las copias.
- **La máquina que compila** guarda en `~/.fastlane-gui` tus apps, tus cuentas, el token, dónde está cada programa, las
  copias de otras ramas, los archivos de los últimos 12 trabajos y 7 copias de la base.

Para volver a una copia: apaga el panel, borra `panel.db-wal` y `panel.db-shm`, pon la copia en su sitio como `panel.db` y
enciéndelo.
