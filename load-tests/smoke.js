import http from 'k6/http';
import { check, sleep } from 'k6';

// Prueba de humo: 1 usuario, 30 s. Valida que el servicio responde y cumple los SLO.
export const options = {
  vus: 1,
  duration: '30s',
  thresholds: {
    http_req_failed: ['rate<0.005'],
    http_req_duration: ['p(95)<500'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'https://mi-app-500845971649.us-central1.run.app';

export default function () {
  for (const path of ['/health', '/', '/api/work?ms=100', '/metrics']) {
    const r = http.get(`${BASE_URL}${path}`);
    check(r, { [`${path} 200`]: (res) => res.status === 200 });
  }
  sleep(1);
}
