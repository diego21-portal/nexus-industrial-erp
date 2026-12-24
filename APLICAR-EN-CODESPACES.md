# Nexus Industrial ERP v0.8.0 desde tu tablet

Este kit se aplica **en el Codespace de tu repositorio** `diego21-portal/nexus-industrial-erp`. Tu clon y tu historial siguen siendo los mismos. El parche parte del commit `200acf0f353760739693af1df8ddda1fd3e27c5e`, que integró v0.7.0 en `main`.

| Archivo | Uso |
| --- | --- |
| `nexus-v0.8.0.patch` | Cambios de código, migraciones, pruebas y documentación. |
| `nexus-v0.8.0-pr.md` | Texto inicial que GitHub CLI puede usar al abrir tu PR. |
| `nexus-v0.8.0-release.md` | Notas para publicar después de fusionar y etiquetar. |
| `SHA256SUMS` | Huellas para comprobar que los archivos llegaron completos. |

Ejecutá **un bloque a la vez** y leé el resultado antes de continuar. Si un comando devuelve un error, detenete en ese paso. En Bash los nombres correctos son `git commit`, `git push -u` y `gh pr`. La fusión se hace con `gh pr merge`.

## 1. Abrí tu Codespace y subí los archivos

En GitHub abrí tu repositorio, tocá **Code**, elegí **Codespaces** y abrí el que vas a usar. En el editor web, abrí **Terminal → New Terminal**. Primero verificá dónde estás.

```bash
git rev-parse --show-toplevel
git remote get-url origin
git status --short --branch
gh auth status
```

`origin` debe apuntar a tu repositorio `diego21-portal/nexus-industrial-erp`. Si ves archivos cambiados que son tuyos, guardá ese trabajo en su rama antes de seguir. Si `gh` te indica que falta iniciar sesión, usá `gh auth login --web` y completá el acceso en GitHub.

Descargá el ZIP en la app Archivos de tu tablet. En el explorador del Codespace, usá el menú de la carpeta raíz **Upload…** y elegí `nexus-v0.8.0-codespaces.zip`. Si tu tablet abre el ZIP al descargarlo, podés subir por separado el parche, los Markdown y `SHA256SUMS`. El primer bloque supone que subiste el ZIP.

```bash
mkdir -p ../nexus-v080-kit
mv -- nexus-v0.8.0-codespaces.zip ../nexus-v080-kit/
unzip -n ../nexus-v080-kit/nexus-v0.8.0-codespaces.zip -d ../nexus-v080-kit
(cd ../nexus-v080-kit && sha256sum -c SHA256SUMS)
git status --short
```

Si subiste los archivos por separado, ejecutá el siguiente bloque. Podés leer este manual en la tablet y conservarlo ahí.

```bash
mkdir -p ../nexus-v080-kit
mv -- nexus-v0.8.0.patch nexus-v0.8.0-pr.md nexus-v0.8.0-release.md SHA256SUMS ../nexus-v080-kit/
(cd ../nexus-v080-kit && sha256sum -c SHA256SUMS)
git status --short
```
 Se guardan fuera de la carpeta del repositorio para que `git add -A` incorpore solo el trabajo de la versión. Dejá el árbol limpio para continuar.

## 2. Creá una rama y aplicá el parche

```bash
git switch main
git pull --ff-only origin main
git switch -c feat/v0.8.0-documentos
git apply --check --whitespace=error ../nexus-v080-kit/nexus-v0.8.0.patch
```

Si `git apply --check` vuelve sin mostrar errores, aplicalo. Eso escribe los cambios en tu rama.

```bash
git apply --whitespace=error ../nexus-v080-kit/nexus-v0.8.0.patch
git status --short
git diff --stat
git diff --check
```

`git status` muestra también los archivos nuevos con `??`. Vas a verlos en el diff completo al preparar el commit. Si `git apply --check` falla, revisá `git log -1 --oneline` y si el parche ya se aplicó. Un `main` que avanzó después de preparar el kit puede necesitar ajustes. Conservá tu trabajo y verificá el conflicto antes de intentar aplicar otra vez.

## 3. Instalá y verificá desde la terminal

El proyecto usa Node.js **24.24.0**, pnpm **12.29.0** y PostgreSQL **18.7** en Docker. Verificá las versiones con `node --version`, `pnpm --version` y `docker info`. Si el Codespace trae `nvm` y otro Node, ejecutá `nvm install 24.24.0` y `nvm use 24.24.0`. Con Corepack disponible, `corepack enable pnpm` y `corepack install` usan la versión fijada en el repositorio. Si no hay Corepack, podés instalar solo el pnpm requerido en tu cuenta de Codespaces.

```bash
npm install --prefix "$HOME/.local/nexus-tools" --no-audit --no-fund pnpm@12.29.0
export PATH="$HOME/.local/nexus-tools/node_modules/.bin:$PATH"
pnpm --version
```

Para ensayar el flujo, usá un Codespace con una base de prueba local. Creá `.env` únicamente si todavía no existe. Si tu base contiene algo que querés conservar, hacé una copia antes de migrar siguiendo `docs/development/documents.md`.

```bash
pnpm install --frozen-lockfile
test -f .env || cp .env.example .env
docker compose up -d --wait db
pnpm db:migrate
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Con **datos descartables** podés ejecutar las pruebas de PostgreSQL y los recorridos en Chromium. Estos comandos crean sus propios usuarios y empresas sintéticas.

```bash
pnpm exec playwright install --only-shell chromium
(
  set -a
  source ./.env
  set +a
  export NEXUS_IDENTITY_TEST_DB=disposable
  pnpm --filter @nexus/api test:documents && pnpm test:e2e
)
```

Si Chromium indica que faltan bibliotecas del sistema, usá `pnpm exec playwright install --with-deps --only-shell chromium` cuando el Codespace permita instalar esas dependencias. Si Docker no está disponible, las demás verificaciones siguen siendo útiles. GitHub Actions ejecuta PostgreSQL y Chromium en el PR.

### Opcional · Abrí la aplicación desde tu tablet

En la pestaña **Ports** del Codespace, agregá el puerto **5173** con visibilidad **Private**. En este modo el navegador usa el dominio HTTPS del Codespace y Vite reenvía las solicitudes a NestJS dentro de la máquina. Si ya tenés API o web de otra prueba activas, detenelas antes.

En una terminal:

```bash
nexus_preview_host="$CODESPACE_NAME-5173.$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN"
APP_ORIGIN="https://$nexus_preview_host" AUTH_ALLOW_INSECURE_LOCAL_HTTP=false pnpm dev:api
```

En otra terminal:

```bash
nexus_preview_host="$CODESPACE_NAME-5173.$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN"
__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS="$nexus_preview_host" pnpm --filter @nexus/web dev --host 0.0.0.0
```

Abrí el puerto 5173 desde **Ports**. Dejá cerrados al exterior la API y PostgreSQL. Para entrar con las cuentas sintéticas y cargar un PDF de ejemplo, seguí la guía `docs/development/documents.md`.

## 4. Revisá, creá el commit y subí tu rama

Primero prepará el cambio y leé los archivos que entrarán en el commit. Si te aparecen archivos que no corresponden a tu trabajo, revisalos antes de continuar.

```bash
git add -A
git diff --cached --stat
git diff --cached --check
git status --short
```

```bash
git commit -m "feat: incorporar planos versionados a las ordenes de trabajo"
git push -u origin HEAD
```

`-u` guarda el vínculo entre tu rama del Codespace y la rama de GitHub. Cuando quieras hacer otra corrección en el mismo PR, repetí `git add -A`, creá un commit y ejecutá `git push`.

## 5. Abrí el PR y esperá los checks

```bash
gh pr create \
  --base main \
  --head "$(git branch --show-current)" \
  --title "feat: planos versionados para Nexus Industrial ERP v0.8.0" \
  --body-file ../nexus-v080-kit/nexus-v0.8.0-pr.md

gh pr view
gh pr view --json url --jq .url
gh pr checks --watch
```

El último comando espera el resultado de GitHub Actions. Si indica que todavía no hay verificaciones, esperá a que GitHub inicie el workflow y repetí `gh pr checks --watch`. Si falla una verificación, abrí el enlace del job, corregí tu rama y volvé a ver los checks del último commit.

Una vez que los checks pasen y hayas revisado **Files changed**, fusioná desde GitHub o desde la terminal. El siguiente bloque guarda el número del PR antes de cambiar de rama.

```bash
nexus_pr_number="$(gh pr view --json number --jq .number)"
gh pr merge "$nexus_pr_number" --merge
gh pr view "$nexus_pr_number" --json state,mergeCommit
```

Si el repositorio solo admite squash, elegí **Squash and merge** en GitHub o cambiá `--merge` por `--squash`. Cualquiera de las dos opciones registra el commit integrado en el PR. Esperá que el estado indique `MERGED` antes de etiquetar.

## 6. Etiquetá el commit que integraste

Volvé a `main` y traé los cambios. Si cerraste la terminal, asigná otra vez `nexus_pr_number` con el número visible en GitHub.

```bash
git switch main
git pull --ff-only origin main
git fetch origin --tags

nexus_merge_commit="$(gh pr view "$nexus_pr_number" --json state,mergeCommit \
  --jq 'select(.state == "MERGED") | .mergeCommit.oid')"

printf 'Commit de la entrega: %s\n' "$nexus_merge_commit"
git ls-remote --tags origin refs/tags/v0.8.0
```

La consulta de la etiqueta debe volver vacía al crearla por primera vez. Si ya aparece, revisá a qué commit apunta antes de continuar.

```bash
test -n "$nexus_merge_commit" &&
  git merge-base --is-ancestor "$nexus_merge_commit" origin/main &&
  git tag -a v0.8.0 "$nexus_merge_commit" -m "Nexus Industrial ERP v0.8.0" &&
  git push origin refs/tags/v0.8.0
```

Ese bloque protege contra etiquetar un PR sin fusionar o un commit que quedó fuera de `main`. La etiqueta apunta al resultado del PR aunque `main` haya recibido más cambios después.

## 7. Publicá la release y comprobá el resultado

```bash
gh release create v0.8.0 \
  --verify-tag \
  --title "Nexus Industrial ERP v0.8.0" \
  --notes-file ../nexus-v080-kit/nexus-v0.8.0-release.md

gh release view v0.8.0 --json url,tagName,isDraft
```

Al final vas a tener el PR fusionado, el tag `v0.8.0` y el enlace a la release. Para ver la lista de entregas desde el navegador, abrí [Releases de Nexus Industrial ERP](https://github.com/diego21-portal/nexus-industrial-erp/releases).
