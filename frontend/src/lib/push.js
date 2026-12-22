import { apiFetch } from './api';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js');
  } catch (err) {
    console.warn('Service worker -rekisteröinti epäonnistui:', err);
    return null;
  }
}

export async function getPushStatus() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { supported: false, permission: 'denied', subscribed: false };
  }
  const permission = Notification.permission;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  return { supported: true, permission, subscribed: Boolean(sub) };
}

export async function subscribeToWebPush(token) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('Selain ei tue Web Push -ilmoituksia');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Ilmoituslupa evätty selaimessa');
  }

  const reg = await navigator.serviceWorker.ready;
  let subscription = await reg.pushManager.getSubscription();

  if (!subscription) {
    const { publicKey } = await apiFetch('/api/push/vapid-public-key', { token });
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });
  }

  const json = subscription.toJSON();
  await apiFetch('/api/push/subscribe', {
    token,
    method: 'POST',
    body: {
      endpoint: json.endpoint,
      keys: json.keys
    }
  });

  return true;
}
