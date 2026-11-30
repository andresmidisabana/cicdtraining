FROM node:20-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package*.json ./

# Solo dependencias de producción, reproducibles gracias al package-lock.json
RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# Ejecutar como usuario sin privilegios (buena práctica; lo exige Trivy/CIS)
USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "app.js"]
