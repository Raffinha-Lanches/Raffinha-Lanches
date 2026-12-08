import { useCallback, useEffect, useRef, useState } from 'react';
import { StructuredAddress } from '../types';

interface ReverseGeocodeResult {
  formattedAddress?: string;
  placeId?: string;
  components?: Partial<StructuredAddress>;
  quotaExceeded?: boolean;
  error?: string;
}

export function useRealtimeGpsAddress(
  onAddressResolved: (
    address: string,
    components?: Partial<StructuredAddress>,
    coords?: { lat: number; lng: number }
  ) => void
) {
  const [tracking, setTracking] = useState(false);
  const [loading, setLoading] = useState(false);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const lastCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  const onAddressRef = useRef(onAddressResolved);

  useEffect(() => {
    onAddressRef.current = onAddressResolved;
  }, [onAddressResolved]);

  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setTracking(false);
    setLoading(false);
  }, []);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const resolveCoords = useCallback(async (lat: number, lng: number) => {
    const prev = lastCoordsRef.current;
    if (
      prev &&
      Math.abs(prev.lat - lat) < 0.00015 &&
      Math.abs(prev.lng - lng) < 0.00015
    ) {
      setLoading(false);
      return;
    }
    lastCoordsRef.current = { lat, lng };

    try {
      const res = await fetch(
        `/api/reverse-geocode?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
      );
      const data = (await res.json()) as ReverseGeocodeResult;

      if (res.status === 429 || data?.quotaExceeded) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        setGpsError(
          'Cota do Google Maps atingida no momento. Digite o endereço manualmente.'
        );
        return;
      }

      if (!res.ok || !data?.formattedAddress) {
        setGpsError(
          data?.error || 'Não foi possível identificar o endereço pelo GPS.'
        );
        return;
      }

      setGpsError(null);
      onAddressRef.current(data.formattedAddress, data.components, { lat, lng });
    } catch {
      setGpsError('Falha de rede ao consultar o endereço pelo GPS.');
    } finally {
      setLoading(false);
    }
  }, []);

  const startWatch = useCallback(
    (highAccuracy: boolean) => {
      if (!('geolocation' in navigator)) return;
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }

      watchIdRef.current = navigator.geolocation.watchPosition(
        (position) => {
          setAccuracy(Math.round(position.coords.accuracy));
          void resolveCoords(
            position.coords.latitude,
            position.coords.longitude
          );
        },
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            stopTracking();
            setGpsError(
              'Permissão de localização bloqueada no equipamento/navegador. Libere o acesso à Localização nas configurações do navegador e tente novamente.'
            );
          } else if (highAccuracy) {
            // Fall back smoothly to Wi-Fi/device network location
            startWatch(false);
          } else {
            setLoading(false);
          }
        },
        {
          enableHighAccuracy: highAccuracy,
          maximumAge: 5000,
          timeout: 15000,
        }
      );
    },
    [resolveCoords, stopTracking]
  );

  const handlePositionError = useCallback(
    async (err: GeolocationPositionError) => {
      setLoading(false);
      setTracking(false);
      if (err.code === err.PERMISSION_DENIED) {
        let stateHint = '';
        try {
          if ('permissions' in navigator && navigator.permissions?.query) {
            const status = await navigator.permissions.query({
              name: 'geolocation',
            });
            if (status.state === 'denied') {
              stateHint =
                ' Clique no ícone de cadeado/configurações na barra de endereço do navegador e permita Localização.';
            }
          }
        } catch {
          // Ignore Permissions API errors
        }
        setGpsError(
          `Permissão de localização negada pelo navegador ou equipamento.${stateHint}`
        );
      } else if (err.code === err.TIMEOUT) {
        setGpsError(
          'Tempo esgotado ao buscar a localização do equipamento. Tente novamente ou digite o endereço.'
        );
      } else {
        setGpsError(
          'Não foi possível acessar a localização do equipamento no momento.'
        );
      }
    },
    []
  );

  const toggleRealtimeGps = useCallback(() => {
    if (tracking) {
      stopTracking();
      return;
    }

    if (!('geolocation' in navigator)) {
      setGpsError('Seu navegador/equipamento não suporta localização por GPS.');
      return;
    }

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setGpsError(
        'A localização do equipamento exige conexão segura (HTTPS).'
      );
      return;
    }

    setGpsError(null);
    setLoading(true);
    setTracking(true);
    lastCoordsRef.current = null;

    // Trigger explicit getCurrentPosition on user click so browser prompts device location
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setAccuracy(Math.round(position.coords.accuracy));
        void resolveCoords(position.coords.latitude, position.coords.longitude);
        startWatch(true);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          void handlePositionError(err);
          return;
        }
        // Fallback to device network / Wi-Fi location (enableHighAccuracy: false)
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            setAccuracy(Math.round(pos.coords.accuracy));
            void resolveCoords(pos.coords.latitude, pos.coords.longitude);
            startWatch(false);
          },
          (fallbackErr) => {
            void handlePositionError(fallbackErr);
          },
          {
            enableHighAccuracy: false,
            maximumAge: 60000,
            timeout: 12000,
          }
        );
      },
      {
        enableHighAccuracy: true,
        maximumAge: 10000,
        timeout: 8000,
      }
    );
  }, [tracking, stopTracking, resolveCoords, startWatch, handlePositionError]);

  return {
    tracking,
    loading,
    accuracy,
    gpsError,
    toggleRealtimeGps,
    stopTracking,
  };
}
