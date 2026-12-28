# Base móvil de Nexus Industrial ERP

La candidata v1.0.0 ofrece una web adaptable y un manifiesto de instalación. La interfaz funciona con los mismos datos, sesión y permisos en escritorio y pantalla angosta. Los recorridos prioritarios son **avisos**, **mis órdenes** y **consulta de planos vinculados**.

## Usar desde el navegador

- Abrí el origen HTTPS del entorno o el puerto privado de Codespaces. Iniciá sesión con la cuenta correspondiente a esa organización.
- En un navegador que ofrezca instalación, elegí **Instalar aplicación** o **Agregar a pantalla de inicio**. El acceso que se crea usa el mismo origen y las políticas de sesión del ERP. La disponibilidad del comando depende del navegador y del dispositivo.
- Usá el menú de módulos y las vistas adaptadas. Para descargar un plano, mantené acceso a la OT o permiso de lectura del catálogo.

La conexión con la API es un requisito de operación. La versión usa el manifiesto para los metadatos y los íconos. Los datos de negocio y las credenciales siguen en el circuito autenticado de la aplicación. Las descargas y respuestas privadas mantienen sus políticas de caché.

## Primer incremento móvil posterior

| Paso | Criterio para avanzar |
| --- | --- |
| Probar en dispositivos reales | Verificar inicio de sesión, teclado, áreas táctiles, descargas y pérdida de conexión en Android y iOS. |
| Medir las tareas del operario | Completar una OT asignada, ver su plano y registrar el resultado con una conexión intermitente. |
| Decidir la distribución | Elegir experiencia web instalada, contenedor o cliente nativo usando requisitos de cámara, notificaciones y distribución administrada. |
| Diseñar sincronización si se necesita | Acotar el contenido que puede persistir, separar datos por empresa, contemplar cierre de sesión y resolver conflictos con las claves y versiones del servidor. |

Una aplicación nativa, publicación en tiendas, trabajo desconectado y avisos del sistema operativo son entregas independientes. Para cada una se revisarán identidad, almacenamiento, actualizaciones y soporte antes de implementarla. [Diagrama de arquitectura](c4.md) · [Pruebas de la candidata](../testing/v1.0.0.md).
