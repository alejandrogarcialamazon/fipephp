export class ApiError extends Error {
  constructor(message, {status = 0, code = 'NETWORK_ERROR', fields = {}, retryAfter = 0} = {}) {
    super(message);
    Object.assign(this, {status, code, fields, retryAfter});
  }
}

// No retries automáticos: un POST puede haber sido confirmado antes de un corte de red.
export async function request(path, {method = 'GET', body, token, signal, withMeta = false, headers: extraHeaders = {}} = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, {once: true});
  if (signal?.aborted) abort();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const headers = {...extraHeaders, Accept: 'application/json'};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`/api/v1${path}`, {
      method, headers, signal: controller.signal, credentials: 'omit', cache: 'no-store',
      redirect: 'error', ...(body === undefined ? {} : {body: JSON.stringify(body)}),
    });
    let payload;
    try { payload = await response.json(); }
    catch { throw new ApiError('El servidor devolvió una respuesta inesperada.', {code: 'INVALID_RESPONSE'}); }
    if (!payload || typeof payload !== 'object' || !payload.meta || typeof payload.meta.request_id !== 'string'
      || !Object.hasOwn(payload, 'data') || !Object.hasOwn(payload, 'error')) {
      throw new ApiError('El servidor devolvió una respuesta inesperada.', {code: 'INVALID_RESPONSE'});
    }
    if (!response.ok) {
      const error = payload.error;
      if (!error || typeof error.code !== 'string' || typeof error.message !== 'string') {
        throw new ApiError('El servidor devolvió una respuesta inesperada.', {code: 'INVALID_RESPONSE'});
      }
      throw new ApiError(error.message, {
        status: response.status, code: error.code,
        fields: error.fields && typeof error.fields === 'object' && !Array.isArray(error.fields) ? error.fields : {},
        retryAfter: Number(response.headers.get('Retry-After')) || 0,
      });
    }
    if (payload.error !== null || payload.data === null) {
      throw new ApiError('El servidor devolvió una respuesta inesperada.', {code: 'INVALID_RESPONSE'});
    }
    return withMeta ? {data: payload.data, meta: payload.meta} : payload.data;
  } catch (error) {
    if (signal?.aborted) throw new ApiError('Consulta cancelada.', {code: 'CANCELLED'});
    if (error instanceof ApiError) throw error;
    throw new ApiError('No pudimos conectar con el servidor. Revisá tu conexión e intentá de nuevo.');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}
