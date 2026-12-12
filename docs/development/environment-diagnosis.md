# Diagnóstico de arranque

**Corte del 12 de diciembre de 2026** · Windows y PowerShell 7.6.9. Es una observación inicial del entorno de desarrollo. Las versiones encontradas no constituyen requisitos de instalación para colaboradores.

## Repositorio

Se identificó un clon ya inicializado de [Nexus Industrial ERP](https://github.com/diego21-portal/nexus-industrial-erp). Al inicio, `main`, `origin/main` y la referencia remota consultada con `git ls-remote` coincidían en `c053ea7`. Solo se versionaba el título de `README.md`. No existían manifiestos, lockfile, aplicación, pipeline ni cambios locales pendientes.

Se conservó el clon existente y se preparó una rama de documentación. Las rutas personales y el documento privado de transferencia quedan fuera de la entrega pública.

## Verificación local

| Comprobación | Observado | Consecuencia |
| --- | --- | --- |
| `git --version`, `git status --short --branch` | Git 2.56.1.windows.2 y árbol inicialmente limpio. | Base disponible para trabajo por rama. |
| `gh --version`, `gh auth status --hostname github.com` | GitHub CLI 2.106.1. La verificación de sesión devolvió código 0. | Sin incluir cuentas privadas, tokens ni salida de autenticación. |
| `node --version`, `npm.cmd --version` | Node.js 26.14.0 y npm 12.0.1. | Hay un runtime disponible. Verificar el proyecto completo antes de fijarlo. |
| `pnpm.cmd --version` | pnpm 12.29.0, código 0. Corepack no se encontró en PATH. | pnpm está disponible directamente. |
| `docker --version`, `docker compose version` | Docker CLI 29.10.1 y Compose v5.8.1. | El cliente está instalado. |
| `docker context show`, `docker info`, `docker desktop status` | Contexto `desktop-linux`. La consulta al servidor falló con código 1. Desktop tampoco devolvió estado operativo. | Falta verificar el motor antes de trabajar con Compose o Testcontainers. No se atribuye una causa. |
| `Get-Command psql` y servicios de Windows | `psql` ausente del PATH. Servicios con nombres de PostgreSQL 17, 18 y 19 detenidos. | No se comprobó una conexión ni la versión de un servidor activo. Elegir una sola instancia aislada para desarrollo. |
| `python --version` y `codex --version` | Python 3.15.2 y Codex CLI 0.174.0. | Herramientas auxiliares. El MVP no depende de Python. |

## Compatibilidad por validar en NEX-01

Fuentes y metadatos consultados el 12 de diciembre de 2026. Los valores son **candidatos**. Las consultas de metadatos no prueban instalación, compilación ni acceso a datos.

| Área | Evidencia consultada | Decisión para el ensayo |
| --- | --- | --- |
| Node.js y workspace | [Ramas LTS](https://nodejs.org/en/about/previous-releases), [instalación de pnpm](https://pnpm.io/installation), [workspaces](https://pnpm.io/workspaces) y [TypeScript strict](https://www.typescriptlang.org/tsconfig/strict.html). | Empezar la comprobación con Node 26 local y pnpm 12.29.0. Mantener la posibilidad de usar Node 24 LTS en el proyecto. |
| API | [Requisitos de NestJS y su CLI](https://docs.nestjs.com/first-steps) y [metadatos de Nest](https://registry.npmjs.org/@nestjs/core/12.6.3). | Candidato NestJS 12.6.3. Verificar generadores y runtime por separado. Si se usa Node 24 con generadores, elegir un parche 24.15 o superior de esa rama. |
| Web | [React con TypeScript](https://react.dev/learn/build-a-react-app-from-scratch), [Vite](https://vite.dev/guide/) y [plugin de React](https://registry.npmjs.org/@vitejs/plugin-react/6.3.1). | Candidatos React y React DOM 19.3.1, Vite 8.4.2 y plugin 6.3.1. Probar un build real y la resolución de tipos. |
| ORM | [Requisitos publicados de Prisma 7](https://www.prisma.io/docs/orm/v7/reference/system-requirements) y metadatos de [CLI](https://registry.npmjs.org/prisma/7.10.1) y [cliente](https://registry.npmjs.org/@prisma/client/7.10.1). | La tabla de Prisma 7 enumera Node 20, 22 y 24 con sus mínimos. Los paquetes 7.10.1 admiten también `>=24.0`. Ensayar CLI, cliente y adaptador PostgreSQL alineados en 7.10.1. No inferir compatibilidad completa con Node 26 a partir de `engines`. |
| TypeScript | Prisma 7 indica 5.4 o posterior. La [CLI de Nest consultada](https://registry.npmjs.org/@nestjs/cli/12.0.15) declara una dependencia propia de TypeScript. | Validar una única versión de compilación del workspace con los decoradores de Nest, los tipos de React y el cliente generado de Prisma. |
| Base | [PostgreSQL admitido por Prisma](https://www.prisma.io/docs/orm/v7/reference/supported-databases) y [ciclo de soporte](https://www.postgresql.org/support/versioning/). | Probar PostgreSQL 18 con parche exacto verificado en el sprint y mantener la misma versión en CI. |

La consulta al registro devolvió una candidata de Prisma CLI 8 y componentes estables 7.10.1 por separado. Evitar instalar etiquetas flotantes por paquete. Revalidar el registro al arrancar, comprobar `engines` y `peerDependencies`, generar el cliente, ejecutar la consulta real y compilar ambas aplicaciones antes de fijar el conjunto.

## Verificaciones pendientes

1. Confirmar el motor con [`docker info`](https://docs.docker.com/reference/cli/docker/system/info/) o disponer de una base descartable equivalente. No hace falta ejecutar ambas modalidades.
2. Validar los candidatos con un entorno limpio, incluyendo la ruta alternativa de Node 24 si la requiere Prisma. Documentar la combinación elegida y repetirla en [GitHub Actions](https://docs.github.com/en/actions/tutorials/build-and-test-code/nodejs).
3. Ejecutar el [primer sprint](sprint-01.md). El diagnóstico no acredita lint, typecheck, build, CI, pruebas de aplicación ni despliegue.
