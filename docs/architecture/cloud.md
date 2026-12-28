# Arquitectura cloud inicial · v1.0.0

El artefacto de Nexus sigue siendo una aplicación modular con PostgreSQL. El runtime entrega la web y la API bajo una URL HTTPS. La base móvil web usa esa misma sesión y esos contratos. El alta de un entorno real queda condicionada al destino, presupuesto y permisos elegidos.

```mermaid
flowchart LR
    B["Navegador web o móvil"] -->|"HTTPS"| I["Ingreso TLS"]
    I -->|"Health y tráfico interno"| A["Node · web Vite y API NestJS"]
    A -->|"TLS · nexus_app"| P[("PostgreSQL")]
    J["Job de migración"] -->|"TLS · nexus_migrator"| P
    C["Registro de imágenes"] -->|"Runtime por digest"| A
    C -->|"Artefacto de migración"| J
    P --> S["Copias y restauración independiente"]
```

| Componente | Decisión inicial | Qué verificar al elegir destino |
| --- | --- | --- |
| App | Contenedor sin privilegios, web compilada de mismo origen, proceso reemplazable. | Recursos por instancia, límite de subida, health checks, cierre del proceso y rotación de secretos. |
| Ingreso | TLS y DNS del destino. Puerto de la app privado. | Certificado, redirección HTTP, origen exacto, límites de solicitudes y configuración de registro. |
| PostgreSQL | Datos, documentos pequeños y sesiones permanecen en PostgreSQL. | Red privada, capacidad y tamaño de copias, TLS, recuperación al punto en el tiempo y límites de conexiones. |
| Migración | Job único con rol separado de la app, artefacto del mismo commit. | Permisos en el esquema dedicado, visibilidad del error y orden de promoción de imágenes. |
| Operación | Health, registros y comprobaciones de restauración antes de publicar. | Retención, destino de alertas, objetivos de recuperación y prueba de rollback. |

La app conserva cookies seguras y protección CSRF en el mismo origen. El límite de autenticación usa la dirección del socket y vive en cada proceso. Detrás de un solo proxy, varios clientes pueden compartir ese límite. Para operar con más tráfico, validá el comportamiento detrás del ingreso real y aplicá límites acordados en el borde. Registrá la capacidad antes de multiplicar instancias.

## Base móvil

La interfaz se adapta a pantallas angostas y entrega un manifiesto e iconos de aplicación. El modo instalable depende del navegador y de servir el origen por HTTPS. El navegador sigue consultando una sesión activa. El runtime no guarda respuestas privadas para uso sin conexión. Una app nativa o trabajo offline necesitarán decisiones adicionales de autenticación, sincronización y manejo de archivos.

La [guía de despliegue](../development/deployment.md) documenta los comandos reproducibles. La elección de proveedor, el costo, el registro remoto y un ensayo de staging quedan para el siguiente paso con autorización del propietario.
