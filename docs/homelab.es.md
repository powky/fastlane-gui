<p align="right"><a href="homelab.md">English</a> · <b>Español</b></p>

# Correrlo en tu homelab

Una Mac es la única computadora que puede compilar para iOS, pero no tiene que estar despierta para que tú veas tus
publicaciones, pidas una o bajes el APK de ayer. Pon el panel en el server que siempre está encendido, y que la Mac
compile.

```
 tu teléfono ────►  server, siempre encendido          tu Mac
 tu laptop          el panel, su cola y su      ◄────  el agente, tu código y tus llaves
                    base de datos                ssh   gradle · xcodebuild · fastlane
```

- **La que se conecta es la Mac**, por un túnel de ssh. No abres ningún puerto en ella, y puede estar detrás de cualquier
  router.
- **Las llaves y los comandos se quedan en la Mac.** El server conoce nombres, versiones y resultados.
- **Si la Mac duerme**, lo que pidas espera en la cola hasta 12h. Si el server se reinicia a mitad de una compilación, la
  compilación sigue y se pone al día después.

## Lo que hace falta

- Un server Linux al que tu Mac entre por `ssh` con una llave, sin escribir una contraseña. Si todavía te la pide:
  `ssh-copy-id usuario@server`.
- En el server, **o** Node 24 o más nuevo con systemd, **o** Docker con compose.
- 100MB de memoria, y disco para los archivos de las últimas compilaciones.

## El camino corto

En la Mac:

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash -s -- --server usuario@server --lan
```

Copia el panel al server, lo deja corriendo y conecta la Mac. `--lan` lo abre a tu red, para entrar desde el teléfono; sin
eso, solo entra la Mac.

Después crea una contraseña, que es con la que entran los demás aparatos, y ábrelo desde la Mac:

```bash
fastlane-gui password
fastlane-gui open
```

`fastlane-gui phone` enseña su dirección con un código para la cámara, y pide la contraseña si no hay. En Docker, si no
puede saberla: `fastlane-gui phone --host 192.168.1.20`.

## Con Docker

Lo mismo, con `--docker`:

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash -s -- --server usuario@server --lan --docker
```

Si el server tiene Docker y no tiene Node, elige esto por su cuenta. En el contenedor solo va el panel. Corre con tu
usuario, con el disco de solo lectura y sin ningún privilegio.

En el server deja esto:

| Qué | Dónde |
| --- | --- |
| `compose.yaml`, `Dockerfile` y `compose.env` con tus opciones | `~/.local/lib/fastlane-gui` |
| La base, los archivos de las compilaciones y las copias diarias | `~/.local/share/fastlane-gui` |
| El contenedor | `fastlane-gui` |

Para mirarlo: `docker logs -f fastlane-gui`.

La Mac encuentra el panel por un archivo de socket en esa carpeta de datos, y por eso el contenedor usa tu usuario. Deja
la carpeta en un disco del propio server: un socket no funciona por NFS ni por SMB.

## Solo Linux, para Android

> [!NOTE]
> De momento fastlane-gui es para macOS. Esto funciona y se probó, pero tómalo como un experimento.

Si solo compilas para Android no necesitas ninguna Mac. En el server, o en cualquier computadora con Linux y systemd:

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash -s -- --lan
```

Ahí viven juntos el panel y el agente. `fastlane-gui doctor` dice lo que falta para compilar, y lo instala con [Homebrew
para Linux](https://brew.sh) si lo tienes. El SDK de Android y Flutter se instalan a mano ahí: te da la página de cada
uno.

No hay una pantalla donde contestar, así que cuando el panel pida permiso, por ejemplo para aceptar un comando que
escribiste, contesta en una terminal de esa computadora:

```bash
fastlane-gui allow
```

Si nadie va a abrir la página, o no hay systemd, como en un contenedor o un runner de CI, instálalo con `--headless` en vez
de `--lan`: [todo se hace con comandos](../README.es.md#solo-con-comandos).

## Tu propio dominio, con HTTPS

El panel habla HTTP sin cifrar. En casa alcanza, pero cualquiera en el mismo wifi podría leerlo. Con un proxy inverso va
cifrado. Dile al panel el nombre que vas a usar, porque no les contesta a los nombres que no conoce:

```bash
./install.sh --host publicaciones.ejemplo.com
```

[Caddy](https://caddyserver.com) no necesita nada más:

```
publicaciones.ejemplo.com {
    reverse_proxy 127.0.0.1:4970
}
```

Con nginx, apaga el buffer para que la salida llegue en vivo, y deja sitio para los archivos grandes:

```nginx
location / {
    proxy_pass http://127.0.0.1:4970;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_http_version 1.1;
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

Con el proxy en el mismo server no te hace falta `--lan`: el panel puede quedarse cerrado (`--local`) y dejar entrar solo
al proxy.

**No lo abras a todo Internet.** Detrás hay una computadora que compila y firma tus apps. Para entrar desde fuera usa una
VPN como [Tailscale](https://tailscale.com) o WireGuard. Con Tailscale, `tailscale serve --bg 4970` en el server te da
hasta el HTTPS: pon en `--host` el nombre que imprime.

## Compilar fuera de casa

Si la Mac no llega directo al server, `--jump` le da otro camino, por ejemplo una máquina de tu VPN:

```bash
./install.sh --jump usuario@100.64.0.5
```

Prueba primero el camino directo, y vuelve a él por su cuenta.

## Mantenerlo

| Para | Corre |
| --- | --- |
| Actualizar el panel y el agente | `fastlane-gui update`, en la Mac |
| Ver por qué no se conecta | `fastlane-gui agent logs`, en la Mac |
| Ver el registro del panel | `journalctl --user -u fastlane-gui` o `docker logs fastlane-gui`, en el server |
| Que siga encendido sin tu sesión abierta | `sudo loginctl enable-linger $USER`, en el server |
| Olvidar la contraseña | `fastlane-gui reset-password`, en la Mac |

**Copias de seguridad.** Cada noche el panel hace una copia de su base, en `~/.local/share/fastlane-gui/backups`, y la Mac
guarda las últimas 7. Para volver a una, apaga el panel, borra `panel.db-wal` y `panel.db-shm`, pon la copia en su sitio
como `panel.db` y enciéndelo.

**Mudarlo a otro server.** Corre `./install.sh --server usuario@server-nuevo` en la Mac. Para llevarte el historial, copia
antes `~/.local/share/fastlane-gui` desde el viejo.

**Quitarlo.** En el server:

```bash
systemctl --user disable --now fastlane-gui        # o: docker rm -f fastlane-gui
rm -r ~/.local/lib/fastlane-gui ~/.config/systemd/user/fastlane-gui.service
```

Tus datos se quedan en `~/.local/share/fastlane-gui` hasta que los borres. En la Mac, `./install.sh --uninstall`.
