import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { Layers, LocateFixed } from 'lucide-react-native';

export interface MapPoint {
  lat: number;
  lng: number;
  label?: string;
}

interface EkrideMapProps {
  pickup?: MapPoint | null;
  drop?: MapPoint | null;
  captain?: MapPoint | null;
  routeCoordinates?: [number, number][];
  selectionMode?: 'pickup' | 'drop' | 'view';
  height?: number;
  onMapTap?: (point: { lat: number; lng: number }) => void;
}

const LEAFLET_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #e2e8f0; }
    .pin-pickup {
      width: 18px; height: 18px; border-radius: 999px;
      background: #16a34a; border: 3px solid #ffffff;
      box-shadow: 0 0 0 6px rgba(22,163,74,0.28), 0 2px 6px rgba(0,0,0,0.3);
    }
    .pin-drop {
      width: 18px; height: 18px; border-radius: 999px;
      background: #dc2626; border: 3px solid #ffffff;
      box-shadow: 0 0 0 6px rgba(220,38,38,0.25), 0 2px 6px rgba(0,0,0,0.3);
    }
    .pin-captain {
      width: 26px; height: 26px; border-radius: 999px;
      background: #0f172a; color: #ffffff; font-size: 13px; font-weight: 800;
      display: flex; align-items: center; justify-content: center;
      border: 2.5px solid #38bdf8;
      box-shadow: 0 0 0 6px rgba(56,189,248,0.28), 0 2px 8px rgba(0,0,0,0.4);
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var map = L.map('map', { zoomControl: false, attributionControl: false }).setView([25.6687, 85.8368], 13);

    var googleStreet = L.tileLayer('https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', { maxZoom: 20 });
    var googleHybrid = L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', { maxZoom: 20 });
    var osmFallback = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 });

    var activeLayer = googleStreet.addTo(map);
    googleStreet.on('tileerror', function () {
      if (map.hasLayer(googleStreet)) {
        map.removeLayer(googleStreet);
        osmFallback.addTo(map);
        activeLayer = osmFallback;
      }
    });

    var pickupMarker = null;
    var dropMarker = null;
    var captainMarker = null;
    var routeLine = null;
    var hasFitted = false;

    function makeIcon(cls, text) {
      return L.divIcon({
        className: '',
        html: '<div class="' + cls + '">' + (text || '') + '</div>',
        iconSize: cls === 'pin-captain' ? [26, 26] : [18, 18],
        iconAnchor: cls === 'pin-captain' ? [13, 13] : [9, 9]
      });
    }

    window.setMapLayer = function(mode) {
      if (activeLayer) map.removeLayer(activeLayer);
      if (mode === 'satellite') {
        activeLayer = googleHybrid.addTo(map);
      } else {
        activeLayer = googleStreet.addTo(map);
      }
    };

    window.recenterMap = function() {
      var pts = [];
      if (pickupMarker) pts.push(pickupMarker.getLatLng());
      if (dropMarker) pts.push(dropMarker.getLatLng());
      if (captainMarker) pts.push(captainMarker.getLatLng());
      if (pts.length >= 2) {
        map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: 16 });
      } else if (pts.length === 1) {
        map.setView(pts[0], 15, { animate: true });
      }
    };

    window.updateMapState = function(payload) {
      if (!payload) return;
      if (payload.pickup && isFinite(payload.pickup.lat) && isFinite(payload.pickup.lng)) {
        var pLL = [payload.pickup.lat, payload.pickup.lng];
        if (!pickupMarker) {
          pickupMarker = L.marker(pLL, { icon: makeIcon('pin-pickup') }).addTo(map);
        } else {
          pickupMarker.setLatLng(pLL);
        }
        if (payload.pickup.label) pickupMarker.bindTooltip(payload.pickup.label);
      } else if (pickupMarker) {
        map.removeLayer(pickupMarker); pickupMarker = null;
      }

      if (payload.drop && isFinite(payload.drop.lat) && isFinite(payload.drop.lng)) {
        var dLL = [payload.drop.lat, payload.drop.lng];
        if (!dropMarker) {
          dropMarker = L.marker(dLL, { icon: makeIcon('pin-drop') }).addTo(map);
        } else {
          dropMarker.setLatLng(dLL);
        }
        if (payload.drop.label) dropMarker.bindTooltip(payload.drop.label);
      } else if (dropMarker) {
        map.removeLayer(dropMarker); dropMarker = null;
      }

      if (payload.captain && isFinite(payload.captain.lat) && isFinite(payload.captain.lng)) {
        var cLL = [payload.captain.lat, payload.captain.lng];
        if (!captainMarker) {
          captainMarker = L.marker(cLL, { icon: makeIcon('pin-captain', 'E') }).addTo(map);
        } else {
          captainMarker.setLatLng(cLL);
        }
      } else if (captainMarker) {
        map.removeLayer(captainMarker); captainMarker = null;
      }

      if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
      if (payload.routeCoordinates && payload.routeCoordinates.length >= 2) {
        routeLine = L.polyline(payload.routeCoordinates, {
          color: '#2563EB',
          weight: 5,
          opacity: 0.88
        }).addTo(map);
      }

      if (!hasFitted || payload.forceFit) {
        window.recenterMap();
        hasFitted = true;
      }
    };

    map.on('click', function(e) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'mapTap',
          lat: Number(e.latlng.lat.toFixed(6)),
          lng: Number(e.latlng.lng.toFixed(6))
        }));
      }
    });
  </script>
</body>
</html>`;

export function EkrideMap({
  pickup,
  drop,
  captain,
  routeCoordinates,
  selectionMode = 'view',
  height = 240,
  onMapTap,
}: EkrideMapProps) {
  const webViewRef = useRef<WebView>(null);
  const [mapReady, setMapReady] = useState(false);
  const [layerMode, setLayerMode] = useState<'street' | 'satellite'>('street');

  const serializedState = useMemo(
    () =>
      JSON.stringify({
        pickup: pickup ?? null,
        drop: drop ?? null,
        captain: captain ?? null,
        routeCoordinates: routeCoordinates ?? [],
        forceFit: true,
      }),
    [pickup, drop, captain, routeCoordinates]
  );

  useEffect(() => {
    if (!mapReady) return;
    webViewRef.current?.injectJavaScript(
      `window.updateMapState && window.updateMapState(${serializedState}); true;`
    );
  }, [mapReady, serializedState]);

  const handleToggleLayer = () => {
    const next = layerMode === 'street' ? 'satellite' : 'street';
    setLayerMode(next);
    webViewRef.current?.injectJavaScript(
      `window.setMapLayer && window.setMapLayer('${next}'); true;`
    );
  };

  const handleRecenter = () => {
    webViewRef.current?.injectJavaScript(`window.recenterMap && window.recenterMap(); true;`);
  };

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        lat?: number;
        lng?: number;
      };
      if (msg.type === 'mapTap' && typeof msg.lat === 'number' && typeof msg.lng === 'number') {
        onMapTap?.({ lat: msg.lat, lng: msg.lng });
      }
    } catch {
      // ignore malformed messages
    }
  };

  return (
    <View style={[styles.container, { height }]}>
      <WebView
        ref={webViewRef}
        source={{ html: LEAFLET_HTML }}
        style={styles.webview}
        javaScriptEnabled
        domStorageEnabled
        originWhitelist={['*']}
        onLoadEnd={() => setMapReady(true)}
        onMessage={handleMessage}
        scrollEnabled={false}
      />

      {selectionMode !== 'view' ? (
        <View
          pointerEvents="none"
          style={[
            styles.modeBadge,
            selectionMode === 'pickup' ? styles.modePickup : styles.modeDrop,
          ]}
        >
          <Text style={styles.modeBadgeText}>
            Tap map to set {selectionMode === 'pickup' ? 'Pickup' : 'Drop'} pin
          </Text>
        </View>
      ) : null}

      <View style={styles.controlsCol}>
        <TouchableOpacity style={styles.controlBtn} onPress={handleToggleLayer}>
          <Layers size={15} color="#0F172A" />
          <Text style={styles.controlText}>
            {layerMode === 'street' ? 'Satellite' : 'Map'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.controlBtn} onPress={handleRecenter}>
          <LocateFixed size={15} color="#0F172A" />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#E2E8F0',
    position: 'relative',
  },
  webview: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  modeBadge: {
    position: 'absolute',
    top: 10,
    left: 10,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 3,
  },
  modePickup: {
    backgroundColor: '#16A34A',
  },
  modeDrop: {
    backgroundColor: '#DC2626',
  },
  modeBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  controlsCol: {
    position: 'absolute',
    right: 10,
    top: 10,
    gap: 6,
    alignItems: 'flex-end',
  },
  controlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.95)',
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 3,
    elevation: 2,
  },
  controlText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
  },
});
