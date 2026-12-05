// Pruebas unitarias/integración ligeras con Jest + Supertest.
// @google/genai se mockea: no se llama a Vertex AI ni se necesitan credenciales.
const mockGenerateContent = jest.fn()

jest.mock('@google/genai', () => ({
  GoogleGenAI: jest.fn().mockImplementation(() => ({
    models: { generateContent: mockGenerateContent },
  })),
}))

const request = require('supertest')
const app = require('../app')

beforeEach(() => {
  mockGenerateContent.mockReset()
  mockGenerateContent.mockResolvedValue({ text: 'respuesta simulada' })
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => jest.restoreAllMocks())

describe('health y raíz', () => {
  test('GET /health responde ok', async () => {
    const res = await request(app).get('/health')
    expect(res.status).toBe(200)
    expect(res.body.status).toBe('ok')
  })

  test('GET / devuelve información del servicio', async () => {
    const res = await request(app).get('/')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ status: 'ok', service: 'cicdtraining' })
  })
})

describe('/api/work', () => {
  test('responde 200 con el tiempo trabajado', async () => {
    const res = await request(app).get('/api/work?ms=10')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ ok: true, worked_ms: 10 })
  })

  test('fail=true simula un error 500', async () => {
    const res = await request(app).get('/api/work?ms=10&fail=true')
    expect(res.status).toBe(500)
    expect(res.body.error).toBe('Error simulado')
  })
})

describe('/api/stress', () => {
  test('ejecuta N tareas concurrentes', async () => {
    const res = await request(app).get('/api/stress?connections=5&ms=10')
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ connections: 5, fulfilled: 5, rejected: 0 })
  })
})

describe('/metrics', () => {
  test('expone métricas en formato Prometheus', async () => {
    await request(app).get('/health')
    const res = await request(app).get('/metrics')
    expect(res.status).toBe(200)
    expect(res.text).toContain('http_requests_total')
    expect(res.text).toContain('http_request_duration_seconds')
  })
})

describe('límites y rate limiting', () => {
  test('/api/stress limita connections a 500', async () => {
    const res = await request(app).get('/api/stress?connections=100000&ms=0')
    expect(res.status).toBe(200)
    expect(res.body.connections).toBe(500)
  })

  test('/health y /metrics exponen status_code como label', async () => {
    await request(app).get('/health')
    const res = await request(app).get('/metrics')
    expect(res.text).toMatch(/http_requests_total\{[^}]*status_code="200"/)
    expect(res.text).toContain('http_active_requests')
  })
})

describe('endpoints de IA (Gemini mockeado)', () => {
  test('POST /api/ai/analyze devuelve el análisis', async () => {
    const res = await request(app).post('/api/ai/analyze').send({ http_req_failed: 0.001 })
    expect(res.status).toBe(200)
    expect(res.body.analysis).toBe('respuesta simulada')
    expect(mockGenerateContent).toHaveBeenCalledTimes(1)
  })

  test('POST /api/ai/sre responde a la pregunta', async () => {
    const res = await request(app).post('/api/ai/sre').send({ question: '¿Cómo va el servicio?' })
    expect(res.status).toBe(200)
    expect(res.body.answer).toBe('respuesta simulada')
  })

  test('POST /api/ai/predict devuelve la predicción', async () => {
    const res = await request(app).post('/api/ai/predict').send({ metrics_history: [{ p95: 120 }] })
    expect(res.status).toBe(200)
    expect(res.body.prediction).toBe('respuesta simulada')
  })

  test('si Gemini falla, responde 500 con el mensaje de error', async () => {
    mockGenerateContent.mockRejectedValue(new Error('fallo simulado'))
    const res = await request(app).post('/api/ai/analyze').send({})
    expect(res.status).toBe(500)
    expect(res.body.error).toBe('fallo simulado')
  })
})
