# CI/CD con GitHub Actions, SonarCloud, Trivy y Google Cloud Run

Laboratorio técnico U2 · Universidad de la Sabana

Pipeline DevOps de extremo a extremo para una aplicación Node.js/Express: integración continua (pruebas, calidad, seguridad, imagen Docker), despliegue continuo a Google Cloud Run con autenticación sin claves (Workload Identity Federation) y verificación de confiabilidad con pruebas de carga y SLOs.

> **Crédito:** este proyecto parte del repositorio base de la profesora, [mafeopa/cicdtraining](https://github.com/mafeopa/cicdtraining). Sobre esa base se agregaron las pruebas automatizadas, el análisis de calidad y seguridad, el escaneo de imágenes, el `Jenkinsfile` equivalente y esta documentación.

---

## Tabla de contenido

1. [Caso de estudio](#caso-de-estudio)
2. [Flujo CI/CD](#flujo-cicd)
3. [Herramientas por fase del ciclo DevOps](#herramientas-por-fase-del-ciclo-devops)
4. [La aplicación](#la-aplicación)
5. [Cómo clonar y correr](#cómo-clonar-y-correr)
6. [Configuración de SonarCloud](#configuración-de-sonarcloud)
7. [Secretos y variables](#secretos-y-variables)
8. [Configuración de Google Cloud](#configuración-de-google-cloud)
9. [Jenkinsfile (equivalente)](#jenkinsfile-equivalente)
10. [Pruebas de carga y SLOs](#pruebas-de-carga-y-slos)
11. [Brechas de seguridad conocidas](#brechas-de-seguridad-conocidas)
12. [Evidencias](#evidencias)

---

## Caso de estudio

**Problema.** Un equipo despliega un servicio web a mano: sin pruebas automáticas, sin revisión de calidad, sin escaneo de vulnerabilidades y con claves de nube guardadas en el repositorio. Cada despliegue es lento, difícil de repetir y arriesgado.

**Solución.** Automatizar todo el camino del commit a producción:

- Cada push o pull request ejecuta compilación, pruebas con cobertura, análisis estático (SonarCloud) y escaneos de seguridad (Trivy) sobre dependencias, Dockerfile e imagen.
- Solo si el CI termina en verde y el commit está en `main`, un segundo workflow construye la imagen, la publica en Artifact Registry y la despliega en Cloud Run.
- GitHub se autentica en Google Cloud con tokens OIDC de corta duración (Workload Identity Federation), restringidos a este repositorio. No hay claves JSON guardadas.
- El servicio expone métricas Prometheus, tiene alertas de SLO y una prueba de carga k6 con umbrales definidos.

**Resultado esperado.** Despliegues repetibles, con compuertas de calidad y seguridad antes de producción, y evidencia (reportes, cobertura, SARIF) en cada ejecución.

---

## Flujo CI/CD

```mermaid
flowchart LR
    Dev[Desarrollador] -->|push / pull request| GH[GitHub]
    GH --> CI

    subgraph CI["Workflow CI (ci.yml)"]
        direction TB
        BT[build-test<br/>npm ci + Jest + cobertura]
        SC[sonarcloud<br/>calidad y cobertura]
        SEC[security<br/>Trivy fs + config + SARIF]
        DB[docker-build<br/>build + Trivy imagen + smoke test /health]
        BT --> SC
        BT --> DB
    end

    CI -->|"éxito en main"| CD

    subgraph CD["Workflow Deploy (deploy.yml)"]
        direction TB
        AUTH[Auth con Google Cloud<br/>Workload Identity Federation]
        PUSH[Build y push<br/>Artifact Registry]
        RUN[Deploy a Cloud Run]
        AUTH --> PUSH --> RUN
    end

    RUN --> SVC[Servicio en vivo HTTPS]
    SVC --> OBS[Cloud Monitoring<br/>métricas, alertas SLO]
    SVC --> K6[Prueba de carga k6]
```

El `Jenkinsfile` implementa el mismo flujo con stages equivalentes (ver [Jenkinsfile](#jenkinsfile-equivalente)).

---

## Herramientas por fase del ciclo DevOps

| Fase | Herramienta | Justificación |
|---|---|---|
| **Plan / Código** | Git + GitHub | Control de versiones, pull requests y protección de rama `main`. |
| **Build** | npm, Docker | `npm ci` da instalaciones reproducibles desde `package-lock.json`; Docker empaqueta la app igual en CI y producción. |
| **Pruebas** | Jest + Supertest | Pruebas de endpoints sin levantar servidor ni llamar a servicios externos (Gemini se simula con un mock). Genera cobertura. |
| **Calidad de código** | SonarCloud | Detecta bugs, code smells y duplicación; muestra la cobertura y aplica un Quality Gate. Gratis para repos públicos. |
| **Seguridad (shift-left)** | Trivy | Un solo escáner para dependencias (CVEs), Dockerfile (malas prácticas) e imagen final. Falla solo con CRITICAL y reporta HIGH; SARIF para la pestaña Security. Se fija por SHA de commit. |
| **Integración continua** | **GitHub Actions** (principal) | Integrado con el repo, sin servidor que mantener, OIDC nativo hacia Google Cloud. |
| **Integración continua (equivalente)** | Jenkins (`Jenkinsfile`) | Demuestra que el flujo no depende de una plataforma; útil donde ya existe Jenkins. |
| **Registro de artefactos** | Artifact Registry | Imágenes versionadas por SHA del commit, dentro del mismo proyecto de GCP. |
| **Despliegue** | Cloud Run | Serverless: escala a cero, HTTPS incluido, sin administrar servidores. |
| **Autenticación en la nube** | Workload Identity Federation | Sin claves JSON de larga duración; el acceso queda limitado a este repositorio. |
| **Pruebas de rendimiento** | k6 | Pruebas de carga como código, con umbrales que reflejan los SLOs. |
| **Observabilidad / Operación** | Prometheus (`prom-client`), Cloud Monitoring | Métricas de la app, dashboard y alertas de SLO (disponibilidad, errores 5xx, latencia p95). |

---

## La aplicación

API Node.js/Express (`app.js`).

| Endpoint | Descripción |
|---|---|
| `GET /health` | Health check usado por Docker, CI y smoke tests. |
| `GET /` | Información del servicio y revisión. |
| `GET /api/work?ms=&fail=` | Simula trabajo con latencia y errores configurables. |
| `GET /api/stress?connections=&ms=` | Simula concurrencia interna. |
| `GET /metrics` | Métricas en formato Prometheus. |
| `POST /api/ai/analyze` · `/sre` · `/predict` | Análisis SRE con Gemini (Vertex AI). |

Variables de entorno:

| Variable | Uso | Valor por defecto |
|---|---|---|
| `PORT` | Puerto HTTP | `8080` |
| `GCP_PROJECT_ID` | Proyecto de Vertex AI para Gemini (lo inyecta el deploy) | sin valor |
| `GCP_LOCATION` | Ubicación de Vertex AI | `global` |
| `GEMINI_MODEL` | Modelo a usar | `gemini-3.5-flash` |

---

## Cómo clonar y correr

```bash
git clone https://github.com/<TU_USUARIO>/cicdtraining.git
cd cicdtraining
npm ci

# Pruebas con cobertura
npm test

# Servidor local en http://localhost:8080
npm start
curl http://localhost:8080/health
```

Con Docker:

```bash
docker build -t cicdtraining:local .
docker run --rm -p 8080:8080 cicdtraining:local
curl http://localhost:8080/health
```

Los endpoints `/api/ai/*` necesitan credenciales de Google Cloud con acceso a Vertex AI (por ejemplo `gcloud auth application-default login` y `GCP_PROJECT_ID`). El resto funciona sin ellas.

Escaneos locales opcionales:

```bash
trivy fs --scanners vuln --severity HIGH,CRITICAL .
trivy config --severity HIGH,CRITICAL .
```

---

## Configuración de SonarCloud

1. Entra a [sonarcloud.io](https://sonarcloud.io) con tu cuenta de GitHub y crea o elige tu organización.
2. **Analyze new project** y selecciona este repositorio.
3. En el proyecto, ve a **Administration → Analysis Method** y desactiva **Automatic Analysis** (el análisis lo hace el workflow).
4. Anota la **organización** y la **Project Key** (Information) y reemplaza los marcadores en `sonar-project.properties`:
   ```properties
   sonar.organization=TU_ORGANIZACION_SONARCLOUD
   sonar.projectKey=TU_PROJECT_KEY
   ```
5. Genera un token en **My Account → Security** y guárdalo como secreto `SONAR_TOKEN` en GitHub (ver abajo).

Si `SONAR_TOKEN` no existe (o el PR viene de un fork), el job `sonarcloud` se omite con un aviso y el resto del pipeline sigue.

---

## Secretos y variables

En GitHub: **Settings → Secrets and variables → Actions → New repository secret**. No se versionan valores en el repositorio.

| Secreto | Para qué | Cómo obtenerlo |
|---|---|---|
| `GCP_PROJECT_ID` | ID del proyecto de GCP | `gcloud config get-value project` |
| `WIF_PROVIDER` | Provider de Workload Identity | `gcloud iam workload-identity-pools providers describe github-provider --location=global --workload-identity-pool=github-pool --format="value(name)"` |
| `WIF_SERVICE_ACCOUNT` | Cuenta de servicio de despliegue | `github-actions-sa@<PROJECT_ID>.iam.gserviceaccount.com` |
| `SONAR_TOKEN` | Token de SonarCloud (opcional) | Ver sección anterior |

Para Jenkins, las credenciales se registran por ID: `sonarqube-token`, `gcp-project-id`, `gcp-deployer-sa-key` (ver cabecera del `Jenkinsfile`).

---

## Configuración de Google Cloud

Se definen variables una sola vez y se reutilizan en los comandos. Reemplaza los valores entre `< >`.

```bash
export PROJECT_ID=<TU_PROJECT_ID>
export PROJECT_NUMBER=$(gcloud projects describe $PROJECT_ID --format="value(projectNumber)")
export REGION=us-central1
export GITHUB_REPO=<TU_USUARIO>/cicdtraining
export DEPLOY_SA=github-actions-sa@$PROJECT_ID.iam.gserviceaccount.com
export RUNTIME_SA=mi-app-runtime@$PROJECT_ID.iam.gserviceaccount.com

gcloud config set project $PROJECT_ID
```

**1. APIs**

```bash
gcloud services enable run.googleapis.com artifactregistry.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com aiplatform.googleapis.com \
  cloudresourcemanager.googleapis.com
```

**2. Artifact Registry**

```bash
gcloud artifacts repositories create mi-app --repository-format=docker --location=$REGION
```

**3. Cuentas de servicio (mínimo privilegio)**

```bash
gcloud iam service-accounts create github-actions-sa --display-name="GitHub Actions SA"
gcloud iam service-accounts create mi-app-runtime --display-name="Cloud Run runtime SA"

for ROLE in roles/run.developer roles/artifactregistry.writer roles/iam.serviceAccountUser; do
  gcloud projects add-iam-policy-binding $PROJECT_ID \
    --member="serviceAccount:$DEPLOY_SA" --role="$ROLE" --condition=None
done

# La app solo necesita llamar a Vertex AI (Gemini)
gcloud projects add-iam-policy-binding $PROJECT_ID \
  --member="serviceAccount:$RUNTIME_SA" --role="roles/aiplatform.user" --condition=None
```

**4. Workload Identity Federation (restringido a este repositorio)**

```bash
gcloud iam workload-identity-pools create github-pool --location=global --display-name="GitHub Pool"

gcloud iam workload-identity-pools providers create-oidc github-provider \
  --location=global --workload-identity-pool=github-pool --display-name="GitHub Provider" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.repository_owner=assertion.repository_owner" \
  --attribute-condition="assertion.repository=='$GITHUB_REPO'" \
  --issuer-uri="https://token.actions.githubusercontent.com"

gcloud iam service-accounts add-iam-policy-binding $DEPLOY_SA \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github-pool/attribute.repository/$GITHUB_REPO"
```

**5. Verificar el despliegue**

Tras un push a `main` con el CI en verde, el workflow `Deploy to Cloud Run` se ejecuta solo (también se puede lanzar a mano con *Run workflow*).

```bash
gcloud run services describe mi-app --region=$REGION --format="value(status.url)"
```

Si el servicio responde `403` y quieres acceso público (decisión consciente, ver brechas):

```bash
gcloud run services add-iam-policy-binding mi-app --region=$REGION \
  --member="allUsers" --role="roles/run.invoker"
```

---

## Jenkinsfile (equivalente)

El `Jenkinsfile` declarativo reproduce el pipeline con un comentario de justificación en cada stage:

| Stage | Equivalente en GitHub Actions |
|---|---|
| Checkout, Install | `build-test` (checkout, `npm ci`) |
| Unit Tests | `build-test` (Jest con cobertura) |
| SonarQube + Quality Gate | `sonarcloud` |
| Dependency Scan (Trivy) | `security` |
| Build Image, Image Scan | `docker-build` |
| Push a Artifact Registry, Deploy a Cloud Run | `deploy.yml` (con aprobación manual `input`, solo `main`) |
| Smoke Test | verificación de `/health` tras el despliegue |
| Load Test k6 (opcional) | parámetro `RUN_LOAD_TEST` |

Diferencia clave: Jenkins no tiene OIDC nativo hacia GCP, así que usa una clave de cuenta de servicio guardada como credencial `gcp-deployer-sa-key`. Es menos seguro que WIF; por eso GitHub Actions es la opción principal.

---

## Pruebas de carga y SLOs

```bash
# Contra un servicio local o desplegado
k6 run -e BASE_URL=http://localhost:8080 load-tests/load.js
k6 run -e BASE_URL=$(gcloud run services describe mi-app --region=$REGION --format="value(status.url)") load-tests/load.js
```

Umbrales (SLOs): errores < 0,5 % y latencia p95 < 500 ms. Las alertas de Cloud Monitoring están en `SLO/` y el dashboard en `dashboard.json`; antes de importarlos reemplaza el nombre del servicio y el proyecto si son distintos.

---

## U3: Monitoreo, alertas y carga

La U2 entregó CI/CD y despliegue en Cloud Run. La U3 agrega observabilidad: Prometheus, Grafana, Alertmanager, Cloud Monitoring, k6 y un smoke test con rollback tras cada despliegue.

### Flujo completo

```mermaid
flowchart LR
    C[Commit] --> CI[CI: pruebas, Sonar, Trivy, imagen]
    CI --> AR[Artifact Registry]
    AR --> CR[Cloud Run]
    CR --> SM[Smoke test + rollback]
    SM --> K6[k6 load-test.yml]
    CR -->|/metrics| P[Prometheus]
    P --> G[Grafana]
    P --> AM[Alertmanager]
    CR --> CM[Cloud Monitoring + alertas]
    K6 --> CR
```

### Levantar el monitoreo

```bash
cd monitoring && cp .env.example .env   # define GRAFANA_ADMIN_PASSWORD
docker compose up -d
```

| Servicio | URL |
|---|---|
| App local | http://localhost:3000 |
| Prometheus | http://localhost:9090 (targets en /targets, reglas en /alerts) |
| Alertmanager | http://localhost:9093 |
| Grafana | http://localhost:3001 (usuario `admin`, clave del `.env`) |

Prometheus recoge cada 15 s la app en Cloud Run (`env="prod"`) y la local (`env="local"`). El dashboard `cicdtraining SLO` se aprovisiona solo.

### SLO y consultas PromQL

| SLO | Objetivo | PromQL |
|---|---|---|
| Errores | 5xx menor a 0,5 % | `sum(rate(http_requests_total{status_code=~"5.."}[5m])) / sum(rate(http_requests_total[5m]))` |
| Latencia | p95 menor a 500 ms | `histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))` |
| Disponibilidad | 99,5 % | `up{job=~"cicdtraining-.*"}` |

Las alertas `HighErrorRate`, `HighLatencyP95` y `ServiceDown` estan en `monitoring/prometheus/alerts.yml`. El receptor de Alertmanager es un webhook de ejemplo; el bloque de correo SMTP esta comentado en `alertmanager.yml`.

### Cloud Monitoring

`SLO/` contiene las politicas de alerta y `dashboard.json`. Para crear canal y alertas: `PROJECT_ID=... EMAIL=... ./SLO/setup-alerts.sh` (pide confirmacion).

### Pruebas de carga k6

```bash
k6 run load-tests/smoke.js
k6 run -e BASE_URL=http://localhost:3000 load-tests/load.js
```

En GitHub: workflow `Load Test` (manual o tras un deploy exitoso). Va aparte del deploy porque mide y alimenta el monitoreo, no detiene el despliegue. Publica el resumen en el job y sube `k6-summary.json`.

### Proteccion de rama (no ejecutado)

```bash
gh api -X PUT repos/andresmidisabana/cicdtraining/branches/main/protection \
  -F required_status_checks[strict]=true \
  -f required_status_checks[contexts][]="Build y pruebas" \
  -f required_status_checks[contexts][]="Validar monitoreo" \
  -F enforce_admins=false -F required_pull_request_reviews=null -F restrictions=null
```

### Evidencias U3

Pendientes de capturar en `docs/evidencias/`: `u3-01-deploy-ok.png`, `u3-02-prometheus-targets.png`, `u3-03-prometheus-alerts.png`, `u3-04-grafana-dashboard.png`, `u3-05-grafana-carga-k6.png`, `u3-06-k6-resumen.png`, `u3-07-alerta-disparada.png`, `u3-08-cloud-monitoring.png`, `u3-09-sonarcloud.png`, `u3-10-actions-load-test.png`.

### Reflexion

Prometheus y Grafana dieron visibilidad de los SLO; k6 convirtio los umbrales en una prueba repetible; el bloqueo de Trivy en U2 enseno a separar CVEs con parche de los que no tienen. Limites: el scrape externo a Cloud Run solo ve una instancia por consulta cuando hay varias, hay cold starts y costo por trafico, y el rate limiting en memoria es por instancia. Siguientes pasos: Cloud Armor, Managed Service for Prometheus y autenticacion del servicio.

Integrante: Andres Felipe Miranda Diaz.

## Brechas de seguridad conocidas

| # | Brecha | Estado | Acción |
|---|---|---|---|
| 1 | Pool de WIF abierto a toda la cuenta de GitHub | Resuelta | El provider exige `assertion.repository == '<usuario>/<repo>'`. |
| 2 | Servicio público sin autenticación (`allUsers`) | Pendiente | Valorar rate limiting o Cloud Armor; revisar `/api/stress` por riesgo de abuso. |
| 3 | `roles/run.admin` en la cuenta de despliegue | Resuelta | Se usa `roles/run.developer`. |
| 4 | Sin escaneo de vulnerabilidades | Resuelta | Trivy sobre dependencias, Dockerfile e imagen. |
| 5 | Sin protección de la rama `main` | Pendiente | Activar branch protection con PR y checks del CI obligatorios. |
| 6 | La app corría con la cuenta de Compute (`roles/editor`) | Resuelta | Cuenta de runtime dedicada con solo `roles/aiplatform.user`. |

Nota: la subida de SARIF a la pestaña **Security** requiere GitHub Advanced Security en repositorios privados. Si no está disponible, el paso no bloquea y los reportes quedan como artefacto de la ejecución.

---

## Evidencias

Agrega aquí las capturas de la entrega.

| # | Evidencia | Captura |
|---|---|---|
| 1 | Workflow CI en verde (4 jobs) | `[CAPTURA: actions-ci-verde.png]` |
| 2 | Pruebas y cobertura (salida de `npm test`) | `[CAPTURA: jest-cobertura.png]` |
| 3 | Dashboard de SonarCloud y Quality Gate | `[CAPTURA: sonarcloud-dashboard.png]` |
| 4 | Resultado de Trivy (dependencias, Dockerfile, imagen) | `[CAPTURA: trivy-resultados.png]` |
| 5 | Pestaña Security con SARIF (si está disponible) | `[CAPTURA: security-sarif.png]` |
| 6 | Workflow Deploy en verde | `[CAPTURA: actions-deploy-verde.png]` |
| 7 | Servicio en Cloud Run respondiendo en `/health` | `[CAPTURA: cloudrun-health.png]` |
| 8 | Imagen en Artifact Registry | `[CAPTURA: artifact-registry.png]` |
| 9 | Resultado de la prueba de carga k6 | `[CAPTURA: k6-resultado.png]` |
| 10 | Ejecución del pipeline en Jenkins (si aplica) | `[CAPTURA: jenkins-pipeline.png]` |

---

## Referencias

- [mafeopa/cicdtraining](https://github.com/mafeopa/cicdtraining) (repositorio base)
- [GitHub Actions](https://docs.github.com/en/actions)
- [Workload Identity Federation](https://cloud.google.com/iam/docs/workload-identity-federation)
- [google-github-actions/auth](https://github.com/google-github-actions/auth) · [deploy-cloudrun](https://github.com/google-github-actions/deploy-cloudrun)
- [SonarCloud](https://docs.sonarsource.com/sonarqube-cloud/) · [Trivy](https://trivy.dev/)
- [Grafana k6](https://grafana.com/docs/k6/)
- [Google Cloud Run](https://cloud.google.com/run/docs)
