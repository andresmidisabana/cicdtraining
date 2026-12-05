// Pipeline declarativo equivalente a .github/workflows/ci.yml + deploy.yml.
// GitHub Actions es la herramienta principal; este Jenkinsfile demuestra el
// mismo flujo en Jenkins.
//
// Credenciales esperadas en Jenkins (Manage Jenkins > Credentials), por ID:
//   sonarqube-token      Secret text   token de SonarQube/SonarCloud
//   gcp-project-id       Secret text   ID del proyecto de GCP
//   gcp-deployer-sa-key  Secret file   clave JSON de la cuenta de servicio de despliegue
//                                      (Jenkins no tiene OIDC/WIF nativo como GitHub Actions)
// Configuración de Jenkins: servidor 'sonarqube' (Manage Jenkins > System),
// agente con Node 20, Docker, Trivy, gcloud y (opcional) k6.

pipeline {
  agent any

  options {
    timestamps()
    timeout(time: 45, unit: 'MINUTES')
    disableConcurrentBuilds()
  }

  parameters {
    booleanParam(name: 'RUN_LOAD_TEST', defaultValue: false,
                 description: 'Ejecutar la prueba de carga k6 tras el despliegue')
  }

  environment {
    REGION       = 'us-central1'
    SERVICE_NAME = 'mi-app'
    IMAGE_LOCAL  = "cicdtraining:${env.BUILD_NUMBER}"
    GCP_PROJECT  = credentials('gcp-project-id')
  }

  stages {

    // Valida la configuración de monitoreo antes de desplegar: evita publicar
    // reglas o compose inválidos (promtool y docker compose config).
    stage('Validate Monitoring Config') {
      steps {
        sh '''
          docker run --rm --entrypoint promtool -v "$PWD/monitoring/prometheus:/etc/prometheus:ro" prom/prometheus:v2.55.1 check config /etc/prometheus/prometheus.yml
          docker run --rm --entrypoint promtool -v "$PWD/monitoring/prometheus:/etc/prometheus:ro" prom/prometheus:v2.55.1 check rules /etc/prometheus/alerts.yml
          GRAFANA_ADMIN_PASSWORD=x docker compose -f monitoring/docker-compose.yml config -q
        '''
      }
    }

    // Trae el código del commit que disparó el build. Base de todo el pipeline.
    stage('Checkout') {
      steps {
        checkout scm
      }
    }

    // npm ci instala exactamente lo del package-lock.json: builds reproducibles.
    stage('Install') {
      steps {
        sh 'node --version && npm ci'
      }
    }

    // Pruebas rápidas (Jest + Supertest, Gemini mockeado) y cobertura para Sonar.
    // Falla temprano si algo se rompió, antes de gastar tiempo en escaneos.
    stage('Unit Tests') {
      steps {
        sh 'npm run test:ci'
      }
      post {
        always {
          archiveArtifacts artifacts: 'coverage/**', allowEmptyArchive: true
        }
      }
    }

    // Análisis estático y calidad del código; el Quality Gate bloquea el
    // pipeline si no se cumplen los umbrales (bugs, cobertura, duplicación).
    stage('SonarQube + Quality Gate') {
      steps {
        withSonarQubeEnv('sonarqube') {
          withCredentials([string(credentialsId: 'sonarqube-token', variable: 'SONAR_TOKEN')]) {
            sh 'npx --yes sonarqube-scanner -Dsonar.token=$SONAR_TOKEN'
          }
        }
        timeout(time: 10, unit: 'MINUTES') {
          waitForQualityGate abortPipeline: true
        }
      }
    }

    // Detecta CVEs en dependencias y malas prácticas del Dockerfile antes de
    // construir la imagen (shift-left). Solo CRITICAL rompe el build.
    stage('Dependency Scan (Trivy)') {
      steps {
        sh 'trivy fs --scanners vuln --severity HIGH,CRITICAL --format table .'
        sh 'trivy config --severity HIGH,CRITICAL --format table .'
        sh 'trivy fs --scanners vuln --severity CRITICAL --exit-code 1 --quiet .'
        sh 'trivy config --severity CRITICAL --exit-code 1 --quiet .'
      }
    }

    // Construye la imagen una sola vez; el mismo artefacto se escanea y se despliega.
    stage('Build Image') {
      steps {
        sh 'docker build -t ${IMAGE_LOCAL} .'
      }
    }

    // Escanea el artefacto final (SO base + librerías) para no desplegar CVEs críticos.
    stage('Image Scan') {
      steps {
        sh 'trivy image --severity HIGH,CRITICAL --format table ${IMAGE_LOCAL}'
        // --ignore-unfixed: solo bloquea CVEs críticos que ya tienen parche
        sh 'trivy image --severity CRITICAL --ignore-unfixed --exit-code 1 --quiet ${IMAGE_LOCAL}'
      }
    }

    // Publica la imagen, etiquetada con el commit, en Artifact Registry.
    // Solo desde main para no llenar el registro con ramas de trabajo.
    stage('Push a Artifact Registry') {
      when { branch 'main' }
      steps {
        withCredentials([file(credentialsId: 'gcp-deployer-sa-key', variable: 'GCP_KEY')]) {
          sh '''
            gcloud auth activate-service-account --key-file="$GCP_KEY"
            gcloud auth configure-docker ${REGION}-docker.pkg.dev --quiet
            IMAGE_REMOTE=${REGION}-docker.pkg.dev/${GCP_PROJECT}/mi-app/mi-app:${GIT_COMMIT}
            docker tag ${IMAGE_LOCAL} ${IMAGE_REMOTE}
            docker push ${IMAGE_REMOTE}
          '''
        }
      }
    }

    // Despliegue a producción: solo main y con aprobación humana explícita.
    stage('Deploy a Cloud Run') {
      when { branch 'main' }
      steps {
        input message: '¿Aprobar despliegue a producción en Cloud Run?', ok: 'Desplegar'
        withCredentials([file(credentialsId: 'gcp-deployer-sa-key', variable: 'GCP_KEY')]) {
          sh '''
            gcloud auth activate-service-account --key-file="$GCP_KEY"
            gcloud run deploy ${SERVICE_NAME} \
              --project=${GCP_PROJECT} --region=${REGION} \
              --image=${REGION}-docker.pkg.dev/${GCP_PROJECT}/mi-app/mi-app:${GIT_COMMIT} \
              --service-account=mi-app-runtime@${GCP_PROJECT}.iam.gserviceaccount.com \
              --set-env-vars=GCP_PROJECT_ID=${GCP_PROJECT}
          '''
        }
      }
    }

    // Verifica que la revisión desplegada responde. Si falla, el build queda rojo.
    // Smoke test post despliegue: /health y /metrics con reintentos.
    stage('Smoke Test') {
      when { branch 'main' }
      steps {
        withCredentials([file(credentialsId: 'gcp-deployer-sa-key', variable: 'GCP_KEY')]) {
          script {
            env.SERVICE_URL = sh(returnStdout: true, script: '''
              gcloud auth activate-service-account --key-file="$GCP_KEY" >/dev/null 2>&1
              gcloud run services describe ${SERVICE_NAME} --project=${GCP_PROJECT} \
                --region=${REGION} --format='value(status.url)'
            ''').trim()
          }
          sh 'curl -fsS --retry 5 --retry-delay 3 --retry-connrefused ${SERVICE_URL}/health'
          sh 'curl -fsS --retry 5 --retry-delay 3 --retry-connrefused ${SERVICE_URL}/metrics | grep -q http_requests_total'
        }
      }
    }

    // Prueba de carga opcional contra el servicio desplegado; los umbrales
    // (errores < 0.5 %, p95 < 500 ms) están definidos en load-tests/load.js.
    stage('Load Test k6 (opcional)') {
      when {
        allOf {
          branch 'main'
          expression { params.RUN_LOAD_TEST }
        }
      }
      steps {
        sh 'k6 run -e BASE_URL=${SERVICE_URL} load-tests/load.js'
      }
    }
  }

  post {
    always  { sh 'docker image rm -f ${IMAGE_LOCAL} || true' }
    success { echo 'Pipeline completado correctamente.' }
    failure { echo 'El pipeline falló: revisa el stage marcado en rojo.' }
  }
}
