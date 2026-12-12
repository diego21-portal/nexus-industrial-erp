# ADR 0002 · Monorepo con pnpm workspaces

**Estado** · Adoptado para el diseño inicial, pendiente de verificar en v0.1.0.

## Contexto y opciones

Una transición nueva de una OT suele modificar el contrato HTTP, la vista, la prueba y la documentación. Repositorios separados permitirían ciclos independientes a cambio de coordinar varias versiones para revisar ese cambio. Un único paquete de aplicación mezclaría dependencias del navegador y del servidor.

## Decisión

Mantener `apps/web` y `apps/api` como paquetes independientes bajo una raíz privada con [pnpm workspaces](https://pnpm.io/workspaces), un lockfile y TypeScript estricto. Cada aplicación declara sus dependencias. La web consume los contratos publicados por la API, sin importar Prisma ni clases internas de NestJS.

Extraer un paquete compartido cuando exista un segundo consumidor concreto. Mantener las pruebas unitarias cerca del código y las de extremo a extremo junto al flujo que ejercitan. Crear carpetas al incorporar su primer archivo útil.

## Consecuencias

Un PR puede cambiar ambos extremos de un contrato de forma verificable. La raíz coordina los scripts y la CI valida inicialmente todo el workspace. Si los tiempos crecen, medir antes de introducir caché remota o ejecución selectiva. El [primer sprint](../development/sprint-01.md) exige una instalación limpia sin reescribir el lockfile.
