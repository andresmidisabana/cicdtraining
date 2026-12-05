#!/usr/bin/env bash
# Crea un canal de correo y 3 políticas de alerta en Cloud Monitoring.
# No se ejecuta solo: revisa PROJECT_ID y EMAIL y confirma antes de correrlo.
set -euo pipefail

PROJECT_ID="${PROJECT_ID:?define PROJECT_ID}"
EMAIL="${EMAIL:?define EMAIL}"
DIR="$(cd "$(dirname "$0")" && pwd)"

echo "Proyecto: $PROJECT_ID | Correo: $EMAIL"
read -r -p "Crear canal y alertas en este proyecto? [s/N] " ok
[ "$ok" = "s" ] || { echo "Cancelado"; exit 1; }

CHANNEL=$(gcloud beta monitoring channels create --project="$PROJECT_ID" \
  --display-name="cicdtraining correo" --type=email \
  --channel-labels="email_address=$EMAIL" --format='value(name)')

for f in alert-errors alert-latency alert-availability; do
  gcloud alpha monitoring policies create --project="$PROJECT_ID" \
    --policy-from-file="$DIR/$f.json" --notification-channels="$CHANNEL"
done
echo "Listo. Canal: $CHANNEL"
