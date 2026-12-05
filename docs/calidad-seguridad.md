# Calidad y seguridad

## SonarCloud
- Quality Gate: Passed (organizacion `andresmidisabana`, proyecto `andresmidisabana_cicdtraining`).
- Cobertura de pruebas: mas del 90 % sobre `app.js`.
- Completar tras la ultima ejecucion: issues abiertos, hotspots revisados y captura `u3-09-sonarcloud.png`.

## Trivy
- Dependencias, Dockerfile e imagen: el gate falla solo con CRITICAL (en imagen, solo con parche disponible).
- Los hallazgos HIGH se reportan en la tabla del CI y como SARIF en los artefactos.

## Recomendaciones priorizadas
1. Rate limiting (implementado con `express-rate-limit`, 600 solicitudes por minuto por IP; excluye `/health` y `/metrics`).
2. Autenticacion de los endpoints `/api/ai/*` y limites de entrada, porque invocan Gemini y generan costo.
3. Cloud Armor delante del servicio para limite global y reglas WAF.
4. Dependabot para rotar dependencias y la imagen base.
5. Proteccion de la rama `main` con los checks del CI obligatorios.
6. Snyk opcional con `SNYK_TOKEN`.
