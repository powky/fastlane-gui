<p align="right"><b>English</b> · <a href="homelab.es.md">Español</a></p>

# Running it in your homelab

A Mac is the only computer that can build for iOS, but it doesn't have to be awake for you to see your releases, ask for
one or download yesterday's APK. Put the panel on the server that is always on, and let the Mac build.

```
 your phone ────►  server, always on               your Mac
 your laptop       the panel, its queue and  ◄──── the agent, your code and your keys
                   its database             ssh    gradle · xcodebuild · fastlane
```

- **The Mac is the one that connects**, through an ssh tunnel. You don't open any port on it, and it can be behind
  whatever router.
- **The keys and the commands stay on the Mac.** The server knows names, versions and results.
- **If the Mac sleeps**, what you ask for waits in the queue for up to 12h. If the server restarts in the middle of a
  build, the build goes on and catches up later.

## What you need

- A Linux server that your Mac can enter by `ssh` with a key, without typing a password. If it still asks for one:
  `ssh-copy-id you@server`.
- On the server, **either** Node 24 or newer with systemd, **or** Docker with compose.
- 100MB of memory, and disk for the files of the latest builds.

## The short way

On the Mac:

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash -s -- --server you@server --lan
```

It copies the panel to the server, leaves it running, and connects the Mac. `--lan` opens it to your network, to get in
from your phone; without it, only the Mac can.

Then open it from the Mac. The first thing there is to create [your password](../README.md#how-you-get-in), which every
device asks for:

```bash
fastlane-gui open
```

`fastlane-gui phone` shows its address with a code for the camera. In Docker, if it can't find the address out:
`fastlane-gui phone --host 192.168.1.20`.

## With Docker

The same, with `--docker`:

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash -s -- --server you@server --lan --docker
```

If the server has Docker and no Node, it chooses this by itself. The container only has the panel. It runs as your user,
with a read-only file system and without any privilege.

It leaves this on the server:

| What | Where |
| --- | --- |
| `compose.yaml`, `Dockerfile` and `compose.env` with your options | `~/.local/lib/fastlane-gui` |
| The database, the files of the builds and the daily backups | `~/.local/share/fastlane-gui` |
| The container | `fastlane-gui` |

To look at it: `docker logs -f fastlane-gui`.

The Mac finds the panel through a socket file in that data folder, which is why the container uses your user. Keep the
folder on a disk of the server itself: a socket doesn't work over NFS or SMB.

## Only Linux, for Android

> [!NOTE]
> fastlane-gui is for macOS for now. This works and was tried, but take it as an experiment.

If you only build for Android you don't need a Mac at all. On the server, or on any Linux computer with systemd:

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash -s -- --lan
```

The panel and the agent live there together. `fastlane-gui doctor` says what is missing to build, and installs it with
[Homebrew for Linux](https://brew.sh) if you have it. The Android SDK and Flutter are installed by hand there: it gives
you the page of each one.

There is no screen to answer on, so when the panel asks for permission, for example to take a command that you wrote,
answer in a terminal of that computer:

```bash
fastlane-gui allow
```

If nobody is going to open the page, or there is no systemd, as in a container or a CI runner, install it with
`--headless` instead of `--lan`: [everything is done with commands](../README.md#only-with-commands).

## From anywhere

From the Mac, and it is done on the server:

```bash
fastlane-gui remote
```

It asks how, with [Tailscale or with a domain of yours](../README.md#from-anywhere), says who will be able to knock, and
does the rest by ssh. The port of the panel stays closed (`--local`): only what it leaves there gets to it. This is what
that is:

| | What | Where |
| --- | --- | --- |
| **Tailscale that is there already** | A door of its own: 443 or, if it is taken, 8443 or 10000 | `tailscale serve status` |
| **Tailscale of the panel**, on a server that has only Docker | The container `fastlane-gui-tailscale`, and its volume with the session. It has no privileges and a network of its own: of the server it only sees a door of the panel | `docker logs fastlane-gui-tailscale` |
| **A domain of yours** | The container `fastlane-gui-https`, with Caddy and the certificate of Let's Encrypt. It has the ports 80 and 443 of the server, no privileges, and of the panel only a door. Without Docker, it is a service with that name | `~/.config/fastlane-gui/https` and `docker logs fastlane-gui-https` |
| **Cloudflare** | The service `fastlane-gui-tunnel`, or a container with that name if there is no systemd | `~/.config/fastlane-gui/cloudflare` |

**The ports 80 and 443 have to be free there.** If a proxy already has them, like Traefik or the one of Coolify, the command
says which one it is and touches nothing: [give the panel to that proxy](#a-proxy-of-your-own) instead. On a server without
Docker only root can open those two, so it asks to run once `sudo setcap cap_net_bind_service=+ep ~/.local/bin/caddy`.

`fastlane-gui remote` says until when the certificate is good, and whether your name still goes to your server. At a home
the address can change: then it shows the record that you have to write now.

Two variables are for whoever has something else in the place of the usual: `FASTLANE_GUI_ACME`, with the address of another
authority that gives certificates like Let's Encrypt does, and `FASTLANE_GUI_DNS`, with the server to ask when your network
doesn't let you ask the ones of outside.

If the panel is open to your network (`--lan`) and that server has Tailscale, your devices also get in by its address
there, like `http://100.101.102.103:4970`, as if they were at home. Closing the way in from the page closes that one too.

On Linux, Tailscale only obeys root. The first time it asks to run `sudo tailscale set --operator=$USER` there, with your
password of the server, which goes straight to `sudo`.

`fastlane-gui remote off` takes it all down, except what lets you open it again without starting over: the volume of
Tailscale, the certificate, the folder of Cloudflare, and the name in its DNS. To delete that too, `docker volume rm
fastlane-gui-tailscale`, `rm -r ~/.config/fastlane-gui/https ~/.config/fastlane-gui/cloudflare`, and the record and the
tunnel in the page of Cloudflare. The record in another DNS and the two ports of your router are yours to take out.

### A proxy of your own

If you already have a reverse proxy, the panel only has to know by which name people come, because it doesn't answer to
names it doesn't know. For a name of the Internet:

```bash
fastlane-gui remote domain releases.example.com --proxy
```

And for one of your network, like `releases.lan`: `./install.sh --host releases.lan`.

[Caddy](https://caddyserver.com) needs nothing else:

```
releases.example.com {
    reverse_proxy 127.0.0.1:4970
}
```

With nginx, turn off the buffering so the output arrives live, and leave room for the big files:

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

With the proxy on the same server you don't need `--lan`: the panel can stay closed (`--local`) and let only the proxy
in. **`X-Forwarded-For` matters**: it is how the panel tells whoever comes from the street from your Mac, which also comes
from that same computer. Caddy and Traefik write it by themselves.

**Never open the port of the panel in your router.** It speaks plain HTTP, and behind it there is a computer that builds
and signs your apps. [What there is between the street and the panel](../README.md#security) is worth a look before you
open it to everybody.

## Building away from home

If the Mac can't reach the server directly, `--jump` gives it another way in, for example a machine of your VPN:

```bash
./install.sh --jump you@100.64.0.5
```

It tries the direct way first, and goes back to it on its own.

## Keeping it

| To | Run |
| --- | --- |
| Update the panel and the agent | `fastlane-gui update`, on the Mac |
| See why it doesn't connect | `fastlane-gui agent logs`, on the Mac |
| See the panel's log | `journalctl --user -u fastlane-gui` or `docker logs fastlane-gui`, on the server |
| Keep it on without signing in to the server | `sudo loginctl enable-linger $USER`, on the server |
| Change the password, if you forgot it | `fastlane-gui password`, on the Mac |
| Start over with who gets in | `fastlane-gui reset-password`, on the Mac |
| Update the Caddy that keeps the certificate | `fastlane-gui remote domain <name>` again, on the Mac: it brings the latest one |
| Update the tunnel of Cloudflare, if it was downloaded from GitHub | `~/.local/bin/cloudflared update`, on the server |

**Backups.** Every night the panel makes a copy of its database, in `~/.local/share/fastlane-gui/backups`, and the Mac
keeps the last 7. To go back to one, stop the panel, delete `panel.db-wal` and `panel.db-shm`, put the copy in place as
`panel.db`, and start it.

**Moving to another server.** Run `./install.sh --server you@new-server` on the Mac. To take the history with you, copy
`~/.local/share/fastlane-gui` from the old one first.

**Removing it.** On the server:

```bash
systemctl --user disable --now fastlane-gui        # or: docker rm -f fastlane-gui
rm -r ~/.local/lib/fastlane-gui ~/.config/systemd/user/fastlane-gui.service
```

Your data stays in `~/.local/share/fastlane-gui` until you delete it. On the Mac, `./install.sh --uninstall`.
