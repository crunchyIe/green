var map            = null;   // Leaflet map object
var userMarker     = null;   // Marker showing GPS position
var routeLayer     = null;   // Polyline drawn for the route
var startMarker    = null;   // Pin at start address
var endMarker      = null;   // Pin at destination
var gpsWatchId     = null;   // ID from navigator.geolocation.watchPosition
var currentMode    = 'walk'; // Selected travel mode: walk / cycle / hike
var activeChecklist= 'walk'; // Which checklist tab is open


var DELHI_LAT = 28.6139;
var DELHI_LON = 77.2090;

// ============================================================
//  1. STARTUP
// ============================================================

window.onload = function () {
  initMap();
  loadConditions(DELHI_LAT, DELHI_LON);
  updateProgress();
};


// ============================================================
//  2. MAP  (uses Leaflet loaded via CDN in index.html)
// ============================================================

function initMap() {
  
  map = L.map('map').setView([DELHI_LAT, DELHI_LON], 13);

  // Add OpenStreetMap tile layer (free, no key needed)
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19
  }).addTo(map);
}


// ============================================================
//  3. GPS  (uses browser Geolocation API)
// ============================================================

function toggleGPS() {
  var btn = document.getElementById('gps-btn');

  // If GPS is already running → stop it
  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
    btn.textContent = '📍 Enable GPS';
    btn.classList.remove('active');
    if (userMarker) { map.removeLayer(userMarker); userMarker = null; }
    return;
  }

  if (!navigator.geolocation) {
    alert('Your browser does not support GPS / Geolocation.');
    return;
  }

  btn.textContent = '⏳ Getting location...';

  // Start watching position — updates automatically as you move
  gpsWatchId = navigator.geolocation.watchPosition(
    function (pos) {
      var lat = pos.coords.latitude;
      var lon = pos.coords.longitude;

      // Draw a green dot on the map for the user's position
      if (!userMarker) {
        var icon = L.divIcon({
          className: '',
          html: '<div style="width:14px;height:14px;background:#16a34a;border:3px solid white;border-radius:50%;box-shadow:0 0 0 6px rgba(22,163,74,0.2);"></div>',
          iconSize: [14, 14],
          iconAnchor: [7, 7]
        });
        userMarker = L.marker([lat, lon], { icon: icon })
          .addTo(map)
          .bindPopup('You are here');
      } else {
        userMarker.setLatLng([lat, lon]);
      }

      map.setView([lat, lon], 15);
      loadConditions(lat, lon); // Update weather for current location
      btn.textContent = '✅ GPS On';
      btn.classList.add('active');
    },
    function (err) {
      btn.textContent = '📍 Enable GPS';
      btn.classList.remove('active');
      gpsWatchId = null;
      alert('Could not get your location: ' + err.message);
    },
    { enableHighAccuracy: true, maximumAge: 3000 }
  );
}


// ============================================================
//  4. TRAVEL MODE
// ============================================================

function selectMode(btn) {
  document.querySelectorAll('.mode-btn').forEach(function (b) {
    b.classList.remove('active');
  });
  btn.classList.add('active');
  currentMode = btn.getAttribute('data-mode');
}


// ============================================================
//  5. ROUTE FINDING
//     Step 1: Geocode both addresses with Nominatim (OpenStreetMap)
//     Step 2: Get route from OSRM (free public routing engine)
//     Step 3: Draw the route polyline on the map
// ============================================================

// Load a pre-set popular route into the inputs and find it
function loadPopularRoute(start, end) {
  document.getElementById('start-input').value = start;
  document.getElementById('end-input').value   = end;
  findRoute();
}

async function findRoute() {
  var startText = document.getElementById('start-input').value.trim();
  var endText   = document.getElementById('end-input').value.trim();

  if (!startText || !endText) {
    showRouteError('Please enter both a start point and a destination.');
    return;
  }

  var btn = document.getElementById('find-btn');
  btn.textContent = '⏳ Searching...';
  btn.disabled = true;
  hideRouteError();
  document.getElementById('route-result').classList.add('hidden');

  try {
    // --- Geocode: address text → lat/lon ---
    var startCoords = await geocode(startText);
    if (!startCoords) {
      showRouteError('Could not find "' + startText + '". Try adding ", Delhi" to the name.');
      return;
    }

    var endCoords = await geocode(endText);
    if (!endCoords) {
      showRouteError('Could not find "' + endText + '". Try adding ", Delhi" to the name.');
      return;
    }

    // --- OSRM: get walking or cycling route ---
    var profile = (currentMode === 'cycle') ? 'bike' : 'foot';
    var osrmUrl = 'https://router.project-osrm.org/route/v1/' + profile + '/'
                + startCoords.lon + ',' + startCoords.lat + ';'
                + endCoords.lon   + ',' + endCoords.lat
                + '?overview=full&geometries=geojson';

    var resp = await fetch(osrmUrl);
    var data = await resp.json();

    if (data.code !== 'Ok' || !data.routes || data.routes.length === 0) {
      showRouteError('No route found between these two places.');
      return;
    }

    var route  = data.routes[0];
    var distKm = (route.distance / 1000).toFixed(1);

    // Calculate travel time using real speeds (not OSRM's car-based estimate)
    //   Walk  → 5 km/h  (average walking pace)
    //   Cycle → 15 km/h (average city cycling pace)
    //   Hike  → 3.5 km/h (slower — uneven trails)
    var speeds   = { walk: 5, cycle: 15, hike: 3.5 };
    var speed    = speeds[currentMode] || 5;
    var timeMins = Math.round((parseFloat(distKm) / speed) * 60);

    // --- Draw the route on the map ---
    if (routeLayer)  { map.removeLayer(routeLayer); }
    if (startMarker) { map.removeLayer(startMarker); }
    if (endMarker)   { map.removeLayer(endMarker); }

    // Convert [lon, lat] coordinates to [lat, lon] for Leaflet
    var latlngs = route.geometry.coordinates.map(function (c) { return [c[1], c[0]]; });

    routeLayer = L.polyline(latlngs, {
      color: '#16a34a',
      weight: 5,
      opacity: 0.85,
      lineCap: 'round'
    }).addTo(map);

    map.fitBounds(routeLayer.getBounds(), { padding: [40, 40] });

    // Pins at start and end
    startMarker = L.marker([startCoords.lat, startCoords.lon])
      .addTo(map)
      .bindPopup('<b>Start:</b> ' + startText)
      .openPopup();

    endMarker = L.marker([endCoords.lat, endCoords.lon])
      .addTo(map)
      .bindPopup('<b>Destination:</b> ' + endText);

    // Show the result strip
    document.getElementById('route-distance').textContent = distKm + ' km';
    document.getElementById('route-time').textContent     = timeMins + ' min';
    document.getElementById('route-result').classList.remove('hidden');

    // Refresh conditions for the starting point
    loadConditions(startCoords.lat, startCoords.lon);

  } catch (err) {
    showRouteError('Something went wrong. Please check your internet connection.');
  } finally {
    btn.textContent = '🔍 Find Route';
    btn.disabled = false;
  }
}

// Geocode using Nominatim (OpenStreetMap geocoder, completely free)
async function geocode(query) {
  try {
    var url = 'https://nominatim.openstreetmap.org/search?q='
            + encodeURIComponent(query)
            + '&format=json&limit=1&countrycodes=in';

    var resp = await fetch(url, {
      headers: { 'User-Agent': 'GreenMiles-Project/1.0' }
    });
    var results = await resp.json();

    if (results && results.length > 0) {
      return { lat: parseFloat(results[0].lat), lon: parseFloat(results[0].lon) };
    }

    // Retry without India filter if nothing found
    url = 'https://nominatim.openstreetmap.org/search?q='
        + encodeURIComponent(query) + '&format=json&limit=1';
    resp    = await fetch(url, { headers: { 'User-Agent': 'GreenMiles-Project/1.0' } });
    results = await resp.json();

    if (results && results.length > 0) {
      return { lat: parseFloat(results[0].lat), lon: parseFloat(results[0].lon) };
    }

    return null; // address not found
  } catch {
    return null;
  }
}

function showRouteError(msg) {
  var el = document.getElementById('route-error');
  el.textContent = '⚠ ' + msg;
  el.classList.remove('hidden');
}
function hideRouteError() {
  document.getElementById('route-error').classList.add('hidden');
}


// ============================================================
//  6. WEATHER + AQI
//     Uses Open-Meteo (https://open-meteo.com) — free, no API key
//     Two endpoints:
//       api.open-meteo.com          → temperature, wind, rain, etc.
//       air-quality-api.open-meteo.com → AQI and PM2.5
// ============================================================

async function loadConditions(lat, lon) {
  document.getElementById('conditions-loading').classList.remove('hidden');
  document.getElementById('conditions-grid').classList.add('hidden');
  document.getElementById('safety-note').classList.add('hidden');

  try {
    // Fetch both APIs at the same time to save time
    var weatherURL = 'https://api.open-meteo.com/v1/forecast'
      + '?latitude=' + lat + '&longitude=' + lon
      + '&current=temperature_2m,apparent_temperature,relative_humidity_2m,'
      + 'wind_speed_10m,precipitation_probability,weather_code'
      + '&wind_speed_unit=kmh&timezone=auto';

    var aqiURL = 'https://air-quality-api.open-meteo.com/v1/air-quality'
      + '?latitude=' + lat + '&longitude=' + lon
      + '&current=pm2_5&domains=cams_global';

    var results = await Promise.all([fetch(weatherURL), fetch(aqiURL)]);
    var weather  = await results[0].json();
    var aqiData  = await results[1].json();

    // Pull out individual values
    var cur      = weather.current;
    var temp     = Math.round(cur.temperature_2m);
    var feels    = Math.round(cur.apparent_temperature);
    var humidity = Math.round(cur.relative_humidity_2m);
    var wind     = Math.round(cur.wind_speed_10m);
    var rain     = Math.round(cur.precipitation_probability || 0);
    var desc     = weatherCodeToText(cur.weather_code);

    // Convert PM2.5 → India's National AQI (NAQI)
    // This is the same scale used by CPCB and shown on Delhi's pollution boards
    var pm25Raw  = aqiData.current.pm2_5 || 0;
    var pm25     = pm25Raw.toFixed(1);
    var aqi      = calcNAQI(pm25Raw); // India NAQI, not US AQI

    // Fill in weather fields
    document.getElementById('w-temp').textContent     = temp + '°C';
    document.getElementById('w-feels').textContent    = feels + '°C';
    document.getElementById('w-humidity').textContent = humidity + '%';
    document.getElementById('w-wind').textContent     = wind + ' km/h';
    document.getElementById('w-rain').textContent     = rain + '%';
    document.getElementById('w-desc').textContent     = desc;

    // Fill in AQI fields
    document.getElementById('aqi-value').textContent = aqi;
    document.getElementById('aqi-pm25').textContent  = pm25 + ' µg/m³';

    var aqiInfo = classifyAQI(aqi);
    var badge   = document.getElementById('aqi-badge');
    badge.textContent = 'NAQI ' + aqi + ' — ' + aqiInfo.label;
    badge.className   = 'aqi-badge ' + aqiInfo.cls;
    document.getElementById('aqi-advice').textContent = aqiInfo.advice;

    // Compute and display the travel score
    var score = computeScore(rain, temp, wind, aqi);
    renderScoreRing(score);

    // Show safety note
    var note = getSafetyNote(aqi, temp, currentMode);
    var noteEl = document.getElementById('safety-note');
    noteEl.textContent = '⚠ ' + note;
    noteEl.classList.remove('hidden');

    // Reveal everything
    document.getElementById('conditions-loading').classList.add('hidden');
    document.getElementById('conditions-grid').classList.remove('hidden');

  } catch (err) {
    document.getElementById('conditions-loading').textContent =
      'Could not load conditions. Check your internet connection.';
  }
}

// Convert Open-Meteo numeric weather code to readable text
function weatherCodeToText(code) {
  if (code === 0)    return 'Clear sky';
  if (code <= 3)     return 'Partly cloudy';
  if (code <= 48)    return 'Foggy';
  if (code <= 57)    return 'Drizzle';
  if (code <= 67)    return 'Rain';
  if (code <= 77)    return 'Snow';
  if (code <= 82)    return 'Rain showers';
  if (code <= 95)    return 'Thunderstorm';
  return 'Severe thunderstorm';
}

// ============================================================
//  INDIA NAQI  (National Air Quality Index — used by CPCB)
//  Calculated from PM2.5 (µg/m³) using India's official breakpoints
//  Source: Central Pollution Control Board (CPCB), India
// ============================================================

// Linear interpolation within a breakpoint range
function linearInterpolate(cLow, cHigh, iLow, iHigh, c) {
  return Math.round(((iHigh - iLow) / (cHigh - cLow)) * (c - cLow) + iLow);
}

// Convert PM2.5 concentration → India NAQI value (0–500)
function calcNAQI(pm25) {
  // India NAQI breakpoints for PM2.5 (µg/m³)  [source: CPCB]
  var bp = [
    { cLow:   0, cHigh:  30, iLow:   0, iHigh:  50 },  // Good
    { cLow:  30, cHigh:  60, iLow:  51, iHigh: 100 },  // Satisfactory
    { cLow:  60, cHigh:  90, iLow: 101, iHigh: 200 },  // Moderate
    { cLow:  90, cHigh: 120, iLow: 201, iHigh: 300 },  // Poor
    { cLow: 120, cHigh: 250, iLow: 301, iHigh: 400 },  // Very Poor
    { cLow: 250, cHigh: 500, iLow: 401, iHigh: 500 }   // Severe
  ];

  for (var i = 0; i < bp.length; i++) {
    if (pm25 <= bp[i].cHigh) {
      return linearInterpolate(bp[i].cLow, bp[i].cHigh, bp[i].iLow, bp[i].iHigh, pm25);
    }
  }
  return 500; // beyond scale
}

// Return India NAQI category label + CSS class + advice
function classifyAQI(naqi) {
  if (naqi <=  50) return { label: 'Good',         cls: 'aqi-good',      advice: 'Air quality is good. Great day for outdoor activity!' };
  if (naqi <= 100) return { label: 'Satisfactory',  cls: 'aqi-moderate',  advice: 'Acceptable. Minor effects possible for very sensitive people.' };
  if (naqi <= 200) return { label: 'Moderate',      cls: 'aqi-sensitive', advice: 'People with breathing problems should limit prolonged outdoor effort.' };
  if (naqi <= 300) return { label: 'Poor',          cls: 'aqi-unhealthy', advice: 'Breathing discomfort for most people on prolonged activity.' };
  if (naqi <= 400) return { label: 'Very Poor',     cls: 'aqi-very-bad',  advice: 'Serious health effects. Wear an N95 mask if going out.' };
  return                   { label: 'Severe',        cls: 'aqi-hazardous', advice: 'Hazardous conditions. Avoid outdoor activity entirely if possible.' };
}

// Short safety tip shown below the conditions panel
function getSafetyNote(aqi, temp, mode) {
  // India NAQI > 200 = Poor or worse
  if (aqi > 200) return 'Air quality is poor today (India NAQI ' + aqi + ') — wear an N95 mask and limit outdoor time.';
  if (temp > 38) return 'Very high temperature! Walk in shaded areas, carry extra water, avoid 12–3 PM.';
  if (mode === 'cycle') return 'Cycling tip: wear your helmet and use designated cycling lanes where available.';
  if (mode === 'hike')  return 'Hiking tip: carry enough water and share your trail plan with a friend.';
  return 'Conditions look decent today. Stay hydrated and enjoy your activity!';
}


// ============================================================
//  7. TRAVEL SCORE  (simple formula, 1–10)
// ============================================================

function computeScore(rainPct, temp, wind, aqi) {
  var score = 10;

  // Rain deduction
  if (rainPct > 60) score -= 3;
  else if (rainPct > 30) score -= 1;

  // AQI deduction (India NAQI: Poor=201-300, Very Poor=301-400, Severe=401+)
  if (aqi > 300) score -= 2;
  else if (aqi > 200) score -= 1;

  // Temperature deduction
  if (temp < 5 || temp > 38) score -= 2;
  else if (temp < 10 || temp > 35) score -= 1;

  // Wind deduction
  if (wind > 50) score -= 2;
  else if (wind > 30) score -= 1;

  return Math.max(1, Math.min(10, score)); // keep between 1 and 10
}

// Animate the SVG ring chart and show the score number
function renderScoreRing(score) {
  var circle  = document.getElementById('score-circle');
  var total   = 2 * Math.PI * 40; // circumference for radius=40
  var offset  = total - (score / 10) * total;

  circle.style.strokeDashoffset = offset;
  circle.style.stroke = score >= 8 ? '#16a34a'
                      : score >= 6 ? '#84cc16'
                      : score >= 4 ? '#f59e0b'
                      :              '#ef4444';

  document.getElementById('score-value').textContent = score;

  var labels = ['Avoid outdoors','Very poor','Poor','Marginal','Below average',
                'Decent','Good','Great','Very good','Perfect!'];
  document.getElementById('score-note').textContent = labels[score - 1] || '';
}


// ============================================================
//  8. SAFETY CHECKLIST
// ============================================================

function switchTab(mode, btn) {
  // Hide all checklists
  ['walk', 'cycle', 'hike'].forEach(function (m) {
    document.getElementById('checklist-' + m).classList.add('hidden');
  });
  document.getElementById('checklist-' + mode).classList.remove('hidden');
  activeChecklist = mode;

  // Update tab button styles
  document.querySelectorAll('.tab-btn').forEach(function (b) { b.classList.remove('active'); });
  btn.classList.add('active');

  updateProgress();
}

// Update the progress bar based on how many boxes are ticked
function updateProgress() {
  var list    = document.getElementById('checklist-' + activeChecklist);
  var all     = list.querySelectorAll('input[type="checkbox"]');
  var checked = list.querySelectorAll('input[type="checkbox"]:checked');

  var pct = all.length > 0 ? (checked.length / all.length * 100) : 0;
  document.getElementById('progress-bar-fill').style.width = pct + '%';
  document.getElementById('progress-text').textContent =
    checked.length + ' of ' + all.length + ' items checked';
}
