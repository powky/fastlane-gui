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

Después ábrelo desde la Mac. Lo primero ahí es crear [tu contraseña](../README.es.md#cómo-se-entra), que la piden todos los
aparatos:

```bash
fastlane-gui open
```

`fastlane-gui phone` enseña su dirección con un código para la cámara. En Docker, si no puede saberla: `fastlane-gui phone
--host 192.168.1.20`.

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

## Desde cualquier parte

Se pide desde la Mac, y se hace en el server:

```bash
fastlane-gui remote
```

Te pregunta cómo, con [Tailscale o con un dominio tuyo](../README.es.md#desde-cualquier-parte), te dice quién va a poder
tocar la puerta y hace el resto por ssh. El puerto del panel se queda cerrado (`--local`): solo llega a él lo que deja en el
server, que es esto:

| | Qué | Dónde |
| --- | --- | --- |
| **El Tailscale que ya está ahí** | Una puerta propia: la 443 o, si está ocupada, la 8443 o la 10000 | `tailscale serve status` |
| **Un Tailscale del panel**, en un server que solo tiene Docker | El contenedor `fastlane-gui-tailscale`, y su volumen con la sesión. No tiene privilegios y su red es aparte: del server solo ve una puerta del panel | `docker logs fastlane-gui-tailscale` |
| **Un dominio tuyo** | El contenedor `fastlane-gui-https`, con Caddy y el certificado de Let's Encrypt. Tiene los puertos 80 y 443 del server, ningún privilegio, y del panel solo una puerta. Sin Docker, es un servicio con ese nombre | `~/.config/fastlane-gui/https` y `docker logs fastlane-gui-https` |
| **Cloudflare** | El servicio `fastlane-gui-tunnel`, o un contenedor con ese nombre si no hay systemd | `~/.config/fastlane-gui/cloudflare` |

**Los puertos 80 y 443 tienen que estar libres ahí.** Si ya los tiene un proxy, como Traefik o el de Coolify, el comando te
dice cuál es y no toca nada: [dale el panel a ese proxy](#un-proxy-tuyo). En un server sin Docker solo root puede abrir esos
dos, así que pide correr una vez `sudo setcap cap_net_bind_service=+ep ~/.local/bin/caddy`.

`fastlane-gui remote` te dice hasta cuándo sirve el certificado, y si tu nombre todavía va a tu server. En una casa la
dirección puede cambiar: entonces te muestra el registro que tienes que escribir ahora.

Hay dos variables para quien tenga otra cosa en lugar de lo usual: `FASTLANE_GUI_ACME`, con la dirección de otra autoridad que
dé certificados como lo hace Let's Encrypt, y `FASTLANE_GUI_DNS`, con el servidor al que preguntar cuando tu red no deja
preguntarles a los de fuera.

Si el panel está abierto a tu red (`--lan`) y ese server tiene Tailscale, tus aparatos también entran por su dirección de
ahí, como `http://100.101.102.103:4970`, igual que si estuvieran en casa. Cerrar la entrada desde la página cierra esa
también.

En Linux, Tailscale solo le hace caso a root. La primera vez pide correr ahí `sudo tailscale set --operator=$USER`, con tu
contraseña del server, que va directo a `sudo`.

`fastlane-gui remote off` lo quita todo, menos lo que te deja abrirlo otra vez sin empezar de cero: el volumen de Tailscale,
el certificado, la carpeta de Cloudflare y el nombre en su DNS. Para borrar eso también, `docker volume rm
fastlane-gui-tailscale`, `rm -r ~/.config/fastlane-gui/https ~/.config/fastlane-gui/cloudflare`, y el registro y el túnel en
la página de Cloudflare. El registro en otro DNS y los dos puertos de tu router te toca quitarlos a ti.

### Un proxy tuyo

Si ya tienes un proxy inverso, el panel solo tiene que saber por qué nombre llega la gente, porque no les contesta a los
nombres que no conoce. Para un nombre de Internet:

```bash
fastlane-gui remote domain publicaciones.ejemplo.com --proxy
```

Y para uno de tu red, como `publicaciones.lan`: `./install.sh --host publicaciones.lan`.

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
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_http_version 1.1;
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

Con el proxy en el mismo server no te hace falta `--lan`: el panel puede quedarse cerrado (`--local`) y dejar entrar solo
al proxy. **`X-Forwarded-For` importa**: es como el panel distingue a quien llega de la calle de tu Mac, que también llega
desde esa misma computadora. Caddy y Traefik lo escriben solos.

**Nunca abras el puerto del panel en tu router.** Habla HTTP sin cifrar, y detrás hay una computadora que compila y firma
tus apps. Vale la pena mirar [qué hay entre la calle y el panel](../README.es.md#seguridad) antes de abrirlo a todos.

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
| Cambiar la contraseña, si la olvidaste | `fastlane-gui password`, en la Mac |
| Empezar de cero con quién entra | `fastlane-gui reset-password`, en la Mac |
| Actualizar el Caddy que mantiene el certificado | `fastlane-gui remote domain <nombre>` otra vez, en la Mac: trae el último |
| Actualizar el túnel de Cloudflare, si se bajó de GitHub | `~/.local/bin/cloudflared update`, en el server |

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
