export const GPS_OPTIONS = Object.freeze({
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 15000
});

export function normalizePosition(position) {
  const lat = position?.coords?.latitude;
  const lng = position?.coords?.longitude;
  const accuracy = position?.coords?.accuracy;
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw Object.assign(new Error('Selaimen sijaintitieto ei ole kelvollinen.'), { code: 'INVALID_POSITION' });
  }
  return {
    lat,
    lng,
    accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? Math.round(accuracy) : null,
    timestamp: Number.isFinite(position.timestamp) ? position.timestamp : Date.now()
  };
}

export function geolocationErrorMessage(error) {
  switch (error?.code) {
    case 1: return 'Sijaintilupa evättiin. Salli sijainti selaimen asetuksista ja yritä uudelleen.';
    case 2: return 'Laitteen sijaintia ei saatu. Tarkista laitteen GPS ja sijaintiasetukset.';
    case 3: return 'Sijainnin haku aikakatkaistiin. Siirry paikkaan, jossa GPS toimii, ja yritä uudelleen.';
    case 'UNSUPPORTED': return 'Tämä selain ei tue laitteen sijaintipalvelua.';
    case 'INVALID_POSITION': return 'Selaimen sijaintitieto ei ollut kelvollinen.';
    default: return 'Sijaintia ei saatu. Tarkista laitteen sijaintiasetukset ja yritä uudelleen.';
  }
}

export function getCurrentPosition(geolocation) {
  if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') {
    return Promise.reject(Object.assign(new Error('Geolocation is unavailable'), { code: 'UNSUPPORTED' }));
  }
  return new Promise((resolve, reject) => {
    geolocation.getCurrentPosition(
      (position) => {
        try { resolve(normalizePosition(position)); }
        catch (error) { reject(error); }
      },
      reject,
      GPS_OPTIONS
    );
  });
}

export function createGpsTracker(geolocation, onPosition, onError) {
  let watchId = null;
  return {
    start() {
      if (watchId !== null) return false;
      if (!geolocation || typeof geolocation.watchPosition !== 'function') {
        onError?.(Object.assign(new Error('Geolocation is unavailable'), { code: 'UNSUPPORTED' }));
        return false;
      }
      try {
        const nextId = geolocation.watchPosition((position) => {
          if (watchId === null) return;
          try { onPosition?.(normalizePosition(position)); }
          catch (error) { this.stop(); onError?.(error); }
        }, (error) => {
          this.stop();
          onError?.(error);
        }, GPS_OPTIONS);
        if (nextId === null || nextId === undefined) {
          onError?.(Object.assign(new Error('Geolocation watch could not start'), { code: 'UNSUPPORTED' }));
          return false;
        }
        watchId = nextId;
        return true;
      } catch (error) {
        onError?.(error);
        return false;
      }
    },
    stop() {
      if (watchId === null) return false;
      geolocation.clearWatch(watchId);
      watchId = null;
      return true;
    },
    get active() { return watchId !== null; }
  };
}
