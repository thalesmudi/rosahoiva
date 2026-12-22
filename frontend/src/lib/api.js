export function getStoredAuth() {
  try {
    const raw = localStorage.getItem('rosahoiva_auth');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredAuth(auth) {
  if (!auth) {
    localStorage.removeItem('rosahoiva_auth');
  } else {
    localStorage.setItem('rosahoiva_auth', JSON.stringify(auth));
  }
}

export async function apiFetch(path, { token, method = 'GET', body, isFormData = false } = {}) {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body && !isFormData) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, {
    method,
    headers,
    body: body ? (isFormData ? body : JSON.stringify(body)) : undefined
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Virhe (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}
