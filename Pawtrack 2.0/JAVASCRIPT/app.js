window.addEventListener('beforeunload', () => {
    sessionStorage.removeItem('pawtrack_user');
});

// --- ALERTAS DE MAX ---
function clima(temp){
  if(temp===undefined || temp===null) return {emoji:'📡', texto:'Sin datos', c:'#9E9E9E', alerta:false};
  if(temp<18) return {emoji:'🥶', texto:'Muy Frío - ¡Abrígalo!', c:'#2196F3', alerta:true};
  if(temp<=25) return {emoji:'😊', texto:'Clima Ideal', c:'#4CAF50', alerta:false};
  if(temp<=32) return {emoji:'☀️', texto:'Calorcito - Dale agüita', c:'#FF9800', alerta:false};
  return {emoji:'🥵', texto:'¡PELIGRO! Mucho calor', c:'#F44336', alerta:true};
}
function alertaMov(m){ return m ? {emoji:'🏃', texto:'En Movimiento', c:'#4CAF50'} : {emoji:'💤', texto:'En Reposo', c:'#607D8B'}; }
function alertaFrec(f){
  if(!f) return {emoji:'❤️', texto:'Sin lectura', c:'#9E9E9E'};
  if(f<60) return {emoji:'❤️', texto:'Frecuencia Baja: '+f+' lpm', c:'#2196F3'};
  if(f<=140) return {emoji:'❤️', texto:'Frecuencia Normal: '+f+' lpm', c:'#E91E63'};
  return {emoji:'❤️', texto:'¡Max agitado! '+f+' lpm', c:'#F44336'};
}
function ponerEmojiArriba(id, emoji, texto, color){
  const el = document.getElementById(id);
  el.innerHTML = `<span style="font-size:32px; display:block; line-height:1.2">${emoji}</span><span style="display:block; font-size:14px">${texto}</span>`;
  el.style.color = color;
  el.style.textAlign = 'center';
}


// AQUÍ ABAJO YA VA TODO LO DEMÁS QUE TENÍAS
const API_URL = window.location.hostname === 'localhost' 
    ? 'http://localhost:3000/api' 
    : '/api';
let currentUser = JSON.parse(sessionStorage.getItem('pawtrack_user')) || null;
let selectedDogId = null;
let selectedDogName = 'Mascota';
let map = null;
let marker = null;
let infoWindow = null;
let mapReady = false;
let trackingInterval = null;

// --- Estado de dispositivo y gráficas ---
let currentDevice = null;          // Último dispositivo consultado del perro seleccionado
let lastTemp = null;
let lastPulso = null;
let chartDate = hoyLocal();        // Día que se muestra en las gráficas (YYYY-MM-DD, hora local)
let chartsInterval = null;
let chartsReady = false;
let chartTemp = null;
let chartPulso = null;
let chartTempDaily = null;
let chartPulsoDaily = null;
let dailyKeys = [];                // Días (YYYY-MM-DD) de las gráficas de historial

const LIMITE_FIEBRE = 39.5;        // Mismo límite que usa el servidor para crear la alerta
const BATERIA_BAJA = 20;           // % por debajo del cual se considera batería baja
const BATERIA_MEDIA = 50;          // % por debajo del cual se muestra en amarillo
const HUECO_HORAS = 10 / 60;       // Si pasan más de 10 min sin datos, la línea se corta
const REFRESCO_GRAFICAS_MS = 15000;

document.addEventListener('DOMContentLoaded', () => {
    if (currentUser) showDashboard();
});

// =====================================================
// UTILIDADES
// =====================================================
function esc(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

function toLocalDateStr(fecha) {
    const y = fecha.getFullYear();
    const m = String(fecha.getMonth() + 1).padStart(2, '0');
    const d = String(fecha.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function hoyLocal() {
    return toLocalDateStr(new Date());
}

function parseLocalDate(str) {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d);
}

function num(valor) {
    if (valor === null || valor === undefined || valor === '') return null;
    const n = Number(valor);
    return isNaN(n) ? null : n;
}

function formatHace(segundos) {
    if (segundos === null || segundos === undefined) return '';
    const s = Math.max(0, Math.round(segundos));
    if (s < 60) return `hace ${s} s`;
    if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
    if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
    return `hace ${Math.floor(s / 86400)} d`;
}

function batteryClass(pct) {
    if (pct === null) return 'none';
    if (pct <= BATERIA_BAJA) return 'low';
    if (pct <= BATERIA_MEDIA) return 'warn';
    return 'ok';
}

// =====================================================
// AUTENTICACIÓN
// =====================================================
function switchTab(tab) {
    document.getElementById('form-login').classList.toggle('hidden', tab !== 'login');
    document.getElementById('form-register').classList.toggle('hidden', tab === 'login');
    document.getElementById('tab-login').classList.toggle('active', tab === 'login');
    document.getElementById('tab-register').classList.toggle('active', tab === 'register');
}

async function handleLogin(e) {
    e.preventDefault();
    const correo = document.getElementById('login-correo').value;
    const contraseña = document.getElementById('login-password').value;

    try {
        const res = await fetch(`${API_URL}/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ correo, contraseña })
        });
        const data = await res.json();
        if (data.success) {
            currentUser = data.usuario;
            sessionStorage.setItem('pawtrack_user', JSON.stringify(currentUser));
            showDashboard();
        } else {
            alert(data.message || 'Credenciales incorrectas');
        }
    } catch (err) {
        alert('Error de conexión con el servidor');
    }
}

async function handleRegister(e) {
    e.preventDefault();
    const nombre = document.getElementById('reg-nombre').value;
    const correo = document.getElementById('reg-correo').value;
    const contraseña = document.getElementById('reg-password').value;

    try {
        const res = await fetch(`${API_URL}/registro`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nombre, correo, contraseña })
        });
        const data = await res.json();
        if (data.success) {
            alert('Cuenta creada. Ahora puedes iniciar sesión.');
            switchTab('login');
        } else {
            alert(data.error || 'No se pudo crear la cuenta');
        }
    } catch (err) {
        console.error(err);
    }
}

function showDashboard() {
    document.getElementById('auth-container').classList.add('hidden');
    document.getElementById('dashboard-container').classList.remove('hidden');
    document.getElementById('user-display-name').innerText = `👤 ${currentUser.nombre}`;
    chartDate = hoyLocal();
    syncDateControls();
    initMap();
    loadDogs();
}

function logout() {
    sessionStorage.removeItem('pawtrack_user');
    window.location.reload();
}

// =====================================================
// MAPA (Google Maps)
// =====================================================

// Callback global requerido por Google Maps JavaScript API
function initMap() {
    const mapElement = document.getElementById('map');
    if (!mapElement || typeof google === 'undefined' || !google.maps) return;
    if (map) {
        mapReady = true;
        return;
    }

    const centroInicial = { lat: 17.7547, lng: -92.5658 };

    map = new google.maps.Map(mapElement, {
        center: centroInicial,
        zoom: 14,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: true,
        styles: [
            { elementType: 'geometry', stylers: [{ color: '#1d2c4d' }] },
            { elementType: 'labels.text.fill', stylers: [{ color: '#8ec3b9' }] },
            { elementType: 'labels.text.stroke', stylers: [{ color: '#1a3646' }] },
            { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#304a7d' }] },
            { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0e1626' }] }
        ]
    });

    infoWindow = new google.maps.InfoWindow();
    mapReady = true;
}

function updateGoogleMarker(lat, lon, dogName) {
    if (!mapReady || !map) return;

    const posicion = { lat: parseFloat(lat), lng: parseFloat(lon) };

    if (marker) {
        marker.setPosition(posicion);
        marker.setTitle(`Ubicación de ${dogName}`);
    } else {
        marker = new google.maps.Marker({
            position: posicion,
            map: map,
            title: `Ubicación de ${dogName}`
        });

        marker.addListener('click', () => {
          
           infoWindow.setContent(`<div style="background: white; padding: 10px;"><strong style="color: #000 !important; font-size: 16px; font-weight: bold;">🐾 Ubicación de ${esc(dogName)}</strong></div>`);
            infoWindow.open(map, marker);
        });
    }

    map.panTo(posicion);
}
let ultimoLugar = "";
async function actualizarLugar(lat, lon) {
  let clave = lat.toFixed(3) + "," + lon.toFixed(3);
  if (clave === ultimoLugar) return;
  ultimoLugar = clave;
  try {
    let resp = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json`);
    let datos = await resp.json();
    let el = document.getElementById("lugar");
    if (el) el.innerText = "Lugar: " + datos.display_name;
  } catch(e) {}
}

// =====================================================
// TABLA DE MASCOTAS (con la batería de SU dispositivo)
// =====================================================
function batteryChipHTML(pct, conectado, codigo) {
    if (!codigo) return '<span class="bat-chip none">Sin collar</span>';
    if (pct === null) return `<span class="bat-chip none" title="${esc(codigo)}">-- %</span>`;
    const icono = pct <= BATERIA_BAJA ? '🪫' : '🔋';
    const estado = conectado ? 'Conectado' : 'Desconectado';
    return `<span class="bat-chip ${batteryClass(pct)}" title="${esc(codigo)} · ${estado}">${icono} ${pct}%</span>`;
}

async function loadDogs() {
    try {
        const res = await fetch(`${API_URL}/perros/${currentUser.id}`);
        const dogs = await res.json();
        const tbody = document.getElementById('dogs-table-body');
        tbody.innerHTML = '';

        if (!Array.isArray(dogs) || dogs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" class="text-center">No hay mascotas registradas.</td></tr>';
            return;
        }

        dogs.forEach((dog, idx) => {
            if (idx === 0 && !selectedDogId) {
                selectedDogId = dog.id;
                selectedDogName = dog.nombre;
            }

            const pct = num(dog.dispositivo_bateria);
            const tr = document.createElement('tr');
            if (dog.id === selectedDogId) tr.classList.add('selected-row');

            tr.innerHTML = `
                <td>#${esc(dog.id)}</td>
                <td><strong>${esc(dog.nombre)}</strong></td>
                <td>${esc(dog.raza || '-')}</td>
                <td>${dog.edad ? esc(dog.edad) + ' años' : '-'}</td>
                <td>${dog.peso ? esc(dog.peso) + ' kg' : '-'}</td>
                <td id="bat-dog-${esc(dog.id)}">${batteryChipHTML(pct, dog.dispositivo_conectado, dog.dispositivo_codigo)}</td>
                <td>
    <button class="btn-rastrear" data-id="${esc(dog.id)}">Rastrear</button>
    <button class="btn-editar" onclick="editDog(${dog.id}, '${esc(dog.nombre)}', '${esc(dog.raza || '')}', ${dog.edad || 1}, ${dog.peso || 10})">Editar</button>
    <button class="btn-eliminar" onclick="deleteDog(${dog.id}, '${esc(dog.nombre)}')">Eliminar</button>
</td>
            `;
            tr.querySelector('.btn-rastrear').addEventListener('click', () => selectDog(dog.id, dog.nombre));
            tbody.appendChild(tr);
        });

        const activeDog = dogs.find(d => d.id === selectedDogId) || dogs[0];
        
        if (activeDog) selectDog(activeDog.id, activeDog.nombre, false);

    } catch (err) {
        console.error(err);
    }
}

// Seleccionar perro y activar rastreo en tiempo real
function selectDog(dogId, dogName, reloadTable = true) {
    const cambioDePerro = dogId !== selectedDogId || reloadTable;
    selectedDogId = dogId;
    selectedDogName = dogName;
    document.getElementById('telemetry-title').innerText = `📡 Telemetría y Ubicación en Vivo (${dogName})`;
    if (reloadTable) loadDogs();

    if (trackingInterval) clearInterval(trackingInterval);
    if (chartsInterval) clearInterval(chartsInterval);

    // Al cambiar de perro se vuelve a mostrar el día de hoy y se limpian las gráficas anteriores
    if (cambioDePerro) {
        currentDevice = null;
        chartDate = hoyLocal();
        syncDateControls();
        if (ensureCharts()) {
            renderDayCharts([]);
            renderDailyCharts([]);
        }
    }

    fetchDogLiveData(dogId, dogName).then(() => refreshCharts());

    trackingInterval = setInterval(() => {
        fetchDogLiveData(dogId, dogName);
    }, 4000);

    // Las gráficas del día de hoy se actualizan solas mientras el dispositivo envía datos
    chartsInterval = setInterval(() => {
        if (chartDate === hoyLocal()) refreshCharts();
    }, REFRESCO_GRAFICAS_MS);
}

// =====================================================
// ESTADO DE CONEXIÓN Y BATERÍA DEL DISPOSITIVO
// =====================================================
function renderConnection(disp) {
    const badge = document.getElementById('conn-badge');
    const grid = document.getElementById('sensor-grid');
    badge.className = 'conn-badge';

    if (!disp || !disp.id) {
        badge.classList.add('off');
        badge.innerText = 'Sin dispositivo';
        grid.classList.remove('stale');
        return;
    }

    if (disp.conectado) {
        badge.classList.add('on');
        badge.innerText = '🟢 Conectado';
        grid.classList.remove('stale');
    } else if (disp.segundos_sin_conexion === null || disp.segundos_sin_conexion === undefined) {
        badge.classList.add('off');
        badge.innerText = 'Nunca se ha conectado';
        grid.classList.add('stale');
    } else {
        badge.classList.add('lost');
        badge.innerText = `🔴 Desconectado · ${formatHace(disp.segundos_sin_conexion)}`;
        grid.classList.add('stale');
    }
}

function renderBattery(disp) {
    const icon = document.getElementById('battery-icon');
    const level = document.getElementById('battery-level');
    const val = document.getElementById('val-bateria');
    const code = document.getElementById('device-code');

    icon.classList.remove('ok', 'warn', 'low');
    val.classList.remove('ok', 'warn', 'low');

    if (!disp || !disp.id) {
        level.style.width = '0%';
        val.innerText = '--';
        code.innerText = 'Sin dispositivo';
        return;
    }

    const pct = num(disp.bateria);
    code.innerText = `Collar ${disp.codigo || '#' + disp.id}`;

    if (pct === null) {
        level.style.width = '0%';
        val.innerText = '--';
        return;
    }

    const nivel = Math.max(0, Math.min(100, Math.round(pct)));
    const clase = batteryClass(nivel);
    level.style.width = `${nivel}%`;
    icon.classList.add(clase);
    val.classList.add(clase);
    val.innerText = `${nivel}%`;
}

// Actualiza la batería de la fila del perro en la tabla sin recargarla completa
function updateDogRowBattery(dogId, disp) {
    const celda = document.getElementById(`bat-dog-${dogId}`);
    if (!celda) return;
    if (!disp || !disp.id) {
        celda.innerHTML = batteryChipHTML(null, false, null);
        return;
    }
    celda.innerHTML = batteryChipHTML(num(disp.bateria), disp.conectado, disp.codigo);
}

// =====================================================
// TELEMETRÍA EN VIVO
// =====================================================

// Función que consulta los datos y actualiza el mapa y la tabla constantemente
async function fetchDogLiveData(dogId, dogName) {
    try {
        const dispRes = await fetch(`${API_URL}/dispositivo/${dogId}`);
        const disp = await dispRes.json();
        if (dogId !== selectedDogId) return; // Se cambió de perro mientras llegaba la respuesta

        const recordsBody = document.getElementById('records-table-body');

        if (!disp.id) {
            currentDevice = null;
            renderConnection(null);
            renderBattery(null);
            updateDogRowBattery(dogId, null);
          ponerEmojiArriba('val-temp', '📡', '--', '#9E9E9E');
ponerEmojiArriba('val-pulso', '❤️', '--', '#9E9E9E');
ponerEmojiArriba('val-actividad', '💤', 'Sin collar', '#9E9E9E');
            document.getElementById('coords-display').innerText = 'Lat: 0.0000 | Lon: 0.0000';
            recordsBody.innerHTML = '<tr><td colspan="4" class="text-center">Perro sin collar vinculado</td></tr>';
            loadAlerts(dogId);
            return;
        }

        currentDevice = disp;
        renderConnection(disp);
        renderBattery(disp);
        updateDogRowBattery(dogId, disp);
        updateLiveBadge();

        // Cargar Historial de Mediciones
        const medRes = await fetch(`${API_URL}/historial-mediciones/${disp.id}`);
        const mediciones = await medRes.json();
        if (dogId !== selectedDogId) return;
        recordsBody.innerHTML = '';

        if (mediciones.length > 0) {
            const ultima = mediciones[0];
const temp = num(ultima.temperatura);
const pulso = num(ultima.pulso);
          lastTemp = temp;
lastPulso = pulso;

const c = clima(temp);
const f = alertaFrec(pulso);
const act = (ultima.actividad || '').toLowerCase();
const enMovimiento = act.includes('mov') || act.includes('camin') || act.includes('activo') || act.includes('paso');
const m = alertaMov(enMovimiento);
ponerEmojiArriba('val-temp', c.emoji, c.texto + (temp !== null ? ` (${temp.toFixed(1)} °C)` : ''), c.c);
ponerEmojiArriba('val-pulso', f.emoji, f.texto, f.c);
ponerEmojiArriba('val-actividad', m.emoji, m.texto, m.c);
            mediciones.forEach(reg => {
                const tr = document.createElement('tr');
                const fecha = new Date(reg.fecha_hora).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
                const t = num(reg.temperatura);
                const p = num(reg.pulso);
                tr.innerHTML = `
                    <td>${fecha}</td>
                    <td>${t === null ? '--' : t.toFixed(1) + ' °C'}</td>
                    <td>${(p === null || p <= 0) ? '--' : p + ' BPM'}</td>
                    <td>${esc(reg.actividad)}</td>
                `;
                recordsBody.appendChild(tr);
            });
        } else {
            document.getElementById('val-temp').innerText = '--';
            document.getElementById('val-pulso').innerText = '--';
            document.getElementById('val-actividad').innerText = 'Sin datos';
            recordsBody.innerHTML = '<tr><td colspan="4" class="text-center">Sin mediciones registradas aún</td></tr>';
        }

        // Cargar Ubicación GPS en Vivo
        const ubRes = await fetch(`${API_URL}/ubicacion/${disp.id}`);
        const ub = await ubRes.json();

        if (ub.latitud && ub.longitud) {
            const lat = parseFloat(ub.latitud);
            const lon = parseFloat(ub.longitud);
            document.getElementById('coords-display').innerText = `Lat: ${lat.toFixed(4)} | Lon: ${lon.toFixed(4)}`;
            updateGoogleMarker(lat, lon, dogName);
            actualizarLugar(lat, lon);
        }

        loadAlerts(dogId);

    } catch (err) {
        console.error('Error actualizando telemetría:', err);
    }
}

async function loadAlerts(dogId) {
    try {
        const res = await fetch(`${API_URL}/alertas/${dogId}`);
        const alertas = await res.json();
        if (dogId !== selectedDogId) return;
        const container = document.getElementById('alerts-list');
        container.innerHTML = '';

        // Avisos generados en el navegador a partir del estado del dispositivo
        const avisos = [];
      // --- ALERTAS DE CLIMA / PULSO ---
const c = clima(lastTemp);
if (c.alerta) {
    avisos.push({ tipo: 'Temperatura del Ambiente', descripcion: `${c.texto} - Actualmente ${lastTemp} °C` });
}
if (lastPulso && lastPulso > 140) {
    avisos.push({ tipo: 'Pulso Alto', descripcion: `¡Max agitado! ${lastPulso} lpm` });
}
if (lastPulso && lastPulso > 0 && lastPulso < 60) {
    avisos.push({ tipo: 'Pulso Bajo', descripcion: `Frecuencia Baja: ${lastPulso} lpm` });
}
        if (currentDevice && currentDevice.id) {
            const pct = num(currentDevice.bateria);
            if (pct !== null && pct <= BATERIA_BAJA) {
                avisos.push({ tipo: 'Batería baja', descripcion: `El collar ${currentDevice.codigo || ''} tiene ${Math.round(pct)}% de batería.` });
            }
            if (!currentDevice.conectado && currentDevice.segundos_sin_conexion !== null && currentDevice.segundos_sin_conexion !== undefined) {
                avisos.push({ tipo: 'Collar desconectado', descripcion: `Sin datos ${formatHace(currentDevice.segundos_sin_conexion)}.` });
            }
        }

        const lista = [...avisos, ...(Array.isArray(alertas) ? alertas : [])];

        if (lista.length === 0) {
            container.innerHTML = '<p class="muted-text">✅ No hay alertas activas para esta mascota.</p>';
            return;
        }

        lista.forEach(a => {
            const div = document.createElement('div');
            div.style.padding = '8px';
            div.style.marginBottom = '8px';
            div.style.background = 'rgba(239, 68, 68, 0.15)';
            div.style.borderLeft = '3px solid #ef4444';
            div.style.borderRadius = '6px';
            div.innerHTML = `<strong>⚠️ ${esc(a.tipo)}:</strong> ${esc(a.descripcion)}`;
            container.appendChild(div);
        });
    } catch (err) {
        console.error(err);
    }
}

// =====================================================
// GRÁFICAS DE TEMPERATURA Y PULSO (UNA POR DÍA)
// =====================================================
function fmtHora(valor, conSegundos = false) {
    const total = Math.round(valor * (conSegundos ? 3600 : 60));
    const h = Math.floor(total / (conSegundos ? 3600 : 60));
    const resto = total - h * (conSegundos ? 3600 : 60);
    const m = conSegundos ? Math.floor(resto / 60) : resto;
    const s = conSegundos ? resto % 60 : null;
    const base = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    return conSegundos ? `${base}:${String(s).padStart(2, '0')}` : base;
}

function ensureCharts() {
    if (chartsReady) return true;
    if (typeof Chart === 'undefined') {
        console.warn('Chart.js no se cargó: revisa la conexión a internet.');
        return false;
    }

    Chart.defaults.color = '#9ca3af';
    Chart.defaults.font.family = "'Outfit', sans-serif";
    Chart.defaults.borderColor = 'rgba(255, 255, 255, 0.08)';

    chartTemp = new Chart(document.getElementById('chart-temp'), dayChartConfig({
        label: 'Temperatura', unidad: '°C', color: '#00e5ff',
        yMin: 35, yMax: 41, decimales: 1, limite: LIMITE_FIEBRE
    }));
    chartPulso = new Chart(document.getElementById('chart-pulso'), dayChartConfig({
        label: 'Pulso', unidad: 'BPM', color: '#ff4d8d',
        yMin: 40, yMax: 180, decimales: 0, limite: null
    }));
    chartTempDaily = new Chart(document.getElementById('chart-temp-daily'), dailyChartConfig({
        unidad: '°C', color: '#00e5ff', yMin: 35, yMax: 41
    }));
    chartPulsoDaily = new Chart(document.getElementById('chart-pulso-daily'), dailyChartConfig({
        unidad: 'BPM', color: '#ff4d8d', yMin: 40, yMax: 180
    }));

    chartsReady = true;
    return true;
}

// Gráfica de un día: eje X = hora del día, eje Y = valor del sensor
function dayChartConfig({ label, unidad, color, yMin, yMax, decimales, limite }) {
    const datasets = [{
        label,
        data: [],
        borderColor: color,
        backgroundColor: color + '22',
        borderWidth: 2,
        pointRadius: 2.5,
        pointHoverRadius: 5,
        tension: 0.25,
        spanGaps: false,
        fill: true
    }];

    if (limite !== null) {
        datasets.push({
            label: `Límite de fiebre (${limite} °C)`,
            data: [],
            borderColor: '#ef4444',
            borderDash: [6, 4],
            borderWidth: 1.5,
            pointRadius: 0,
            pointHoverRadius: 0,
            fill: false
        });
    }

    return {
        type: 'line',
        data: { datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            parsing: false,
            normalized: true,
            interaction: { mode: 'nearest', axis: 'x', intersect: false },
            scales: {
                x: {
                    type: 'linear',
                    min: 0,
                    max: 24,
                    ticks: { stepSize: 3, callback: v => fmtHora(v) },
                    grid: { color: 'rgba(255, 255, 255, 0.06)' }
                },
                y: {
                    suggestedMin: yMin,
                    suggestedMax: yMax,
                    grid: { color: 'rgba(255, 255, 255, 0.06)' }
                }
            },
            plugins: {
                legend: { display: limite !== null, labels: { boxWidth: 12 } },
                tooltip: {
                    filter: item => item.datasetIndex === 0,
                    callbacks: {
                        title: items => fmtHora(items[0].parsed.x, true),
                        label: ctx => (ctx.parsed.y === null ? null : `${label}: ${ctx.parsed.y.toFixed(decimales)} ${unidad}`)
                    }
                }
            }
        }
    };
}

// Gráfica de los últimos 7 días: mínimo, promedio y máximo de cada día
function dailyChartConfig({ unidad, color, yMin, yMax }) {
    const radioDia = ctx => (dailyKeys[ctx.dataIndex] === chartDate ? 7 : 3);
    const base = { tension: 0.25, spanGaps: false, pointHoverRadius: 7, pointRadius: radioDia };

    return {
        type: 'line',
        data: {
            labels: [],
            datasets: [
                { ...base, label: 'Máx', data: [], borderColor: color + 'aa', borderDash: [5, 4], borderWidth: 1.5, pointBackgroundColor: color + 'aa' },
                { ...base, label: 'Promedio', data: [], borderColor: color, borderWidth: 2.5, pointBackgroundColor: color, backgroundColor: color + '22' },
                { ...base, label: 'Mín', data: [], borderColor: color + '66', borderDash: [5, 4], borderWidth: 1.5, pointBackgroundColor: color + '66' }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: 'index', intersect: false },
            onClick: (evt, _els, chart) => {
                const puntos = chart.getElementsAtEventForMode(evt, 'index', { intersect: false }, true);
                if (puntos.length) setChartDate(dailyKeys[puntos[0].index]);
            },
            scales: {
                y: { suggestedMin: yMin, suggestedMax: yMax, grid: { color: 'rgba(255, 255, 255, 0.06)' } },
                x: { grid: { display: false } }
            },
            plugins: {
                legend: { labels: { boxWidth: 12 } },
                tooltip: {
                    callbacks: {
                        label: ctx => ctx.parsed.y === null ? null : `${ctx.dataset.label}: ${ctx.parsed.y} ${unidad}`
                    }
                }
            }
        }
    };
}

// Convierte las mediciones del día en puntos {x: hora decimal, y: valor}.
// Se omiten lecturas vacías o en 0 y se corta la línea si el collar estuvo desconectado un rato.
function buildSeries(rows, campo) {
    const puntos = [];
    const valores = [];
    let xAnterior = null;

    rows.forEach(r => {
        const y = num(r[campo]);
        if (y === null || y <= 0) return;

        const d = new Date(r.fecha_hora);
        const x = d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;

        if (xAnterior !== null && x - xAnterior > HUECO_HORAS) {
            puntos.push({ x: xAnterior + 0.0001, y: null });
        }
        puntos.push({ x, y });
        valores.push(y);
        xAnterior = x;
    });

    return { puntos, valores };
}

function statsTexto(valores, decimales, unidad) {
    if (valores.length === 0) return 'Mín -- | Prom -- | Máx --';
    const min = Math.min(...valores);
    const max = Math.max(...valores);
    const prom = valores.reduce((a, b) => a + b, 0) / valores.length;
    return `Mín ${min.toFixed(decimales)} | Prom ${prom.toFixed(decimales)} | Máx ${max.toFixed(decimales)} ${unidad}`;
}

function updateDayChart(chart, puntos, maxX, paso, limiteY) {
    chart.data.datasets[0].data = puntos;
    chart.data.datasets[0].pointRadius = puntos.length > 150 ? 0 : 2.5;
    if (chart.data.datasets[1] && limiteY !== null) {
        chart.data.datasets[1].data = [{ x: 0, y: limiteY }, { x: maxX, y: limiteY }];
    }
    chart.options.scales.x.max = maxX;
    chart.options.scales.x.ticks.stepSize = paso;
    chart.update('none');
}

function renderDayCharts(rows) {
    if (!ensureCharts()) return;

    const temp = buildSeries(rows, 'temperatura');
    const pulso = buildSeries(rows, 'pulso');

    // En el día de hoy el eje solo llega un poco más allá de la hora actual
    let maxX = 24;
    if (chartDate === hoyLocal()) {
        const ahora = new Date();
        const horaActual = ahora.getHours() + ahora.getMinutes() / 60;
        maxX = Math.min(24, Math.max(6, Math.ceil(horaActual) + 1));
    }
    const paso = maxX <= 12 ? 1 : (maxX <= 18 ? 2 : 3);

    updateDayChart(chartTemp, temp.puntos, maxX, paso, LIMITE_FIEBRE);
    updateDayChart(chartPulso, pulso.puntos, maxX, paso, null);

    document.getElementById('stats-temp').innerText = statsTexto(temp.valores, 1, '°C');
    document.getElementById('stats-pulso').innerText = statsTexto(pulso.valores, 0, 'BPM');
    document.getElementById('empty-temp').classList.toggle('hidden', temp.valores.length > 0);
    document.getElementById('empty-pulso').classList.toggle('hidden', pulso.valores.length > 0);
}

function renderDailyCharts(resumen) {
    if (!ensureCharts()) return;

    const porDia = {};
    resumen.forEach(r => { porDia[r.dia] = r; });

    dailyKeys = [];
    const etiquetas = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        dailyKeys.push(toLocalDateStr(d));
        etiquetas.push(d.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'numeric' }));
    }

    const serie = (campo) => dailyKeys.map(k => (porDia[k] ? num(porDia[k][campo]) : null));
    const hayDatos = dailyKeys.some(k => porDia[k]);

    const llenar = (chart, max, prom, min) => {
        chart.data.labels = etiquetas;
        chart.data.datasets[0].data = max;
        chart.data.datasets[1].data = prom;
        chart.data.datasets[2].data = min;
        chart.update('none');
    };

    llenar(chartTempDaily, serie('temp_max'), serie('temp_prom'), serie('temp_min'));
    llenar(chartPulsoDaily, serie('pulso_max'), serie('pulso_prom'), serie('pulso_min'));

    document.getElementById('empty-temp-daily').classList.toggle('hidden', hayDatos);
    document.getElementById('empty-pulso-daily').classList.toggle('hidden', hayDatos);
}

// Consulta al servidor los datos del día elegido y el resumen de los últimos 7 días
async function refreshCharts() {
    if (!ensureCharts()) return;

    if (!currentDevice || !currentDevice.id) {
        renderDayCharts([]);
        renderDailyCharts([]);
        return;
    }

    const dispositivoId = currentDevice.id;
    const perroSolicitado = selectedDogId;
    const diaSolicitado = chartDate;

    const inicio = parseLocalDate(diaSolicitado);
    const fin = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + 1);
    const offset = new Date().getTimezoneOffset();

    try {
        const [resDia, resResumen] = await Promise.all([
            fetch(`${API_URL}/mediciones-dia/${dispositivoId}?inicio=${encodeURIComponent(inicio.toISOString())}&fin=${encodeURIComponent(fin.toISOString())}`),
            fetch(`${API_URL}/resumen-diario/${dispositivoId}?dias=7&offset=${offset}`)
        ]);
        const filasDia = await resDia.json();
        const resumen = await resResumen.json();

        // Si mientras tanto se cambió de perro o de día, se descarta esta respuesta
        if (perroSolicitado !== selectedDogId || diaSolicitado !== chartDate) return;

        renderDayCharts(Array.isArray(filasDia) ? filasDia : []);
        renderDailyCharts(Array.isArray(resumen) ? resumen : []);
        updateLiveBadge();
    } catch (err) {
        console.error('Error cargando gráficas:', err);
    }
}

// --- Controles de fecha ---
function syncDateControls() {
    const hoy = hoyLocal();
    const input = document.getElementById('chart-date');
    if (!input) return;

    input.value = chartDate;
    input.max = hoy;
    document.getElementById('btn-day-next').disabled = chartDate >= hoy;

    const fechaLarga = parseLocalDate(chartDate).toLocaleDateString('es-MX', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    });
    const titulo = document.getElementById('charts-title');
    titulo.innerText = `📈 Gráficas de Salud — ${selectedDogName} (${fechaLarga})`;

    updateLiveBadge();
}

// "En vivo" solo se muestra si se ve el día de hoy y el collar está conectado
function updateLiveBadge() {
    const badge = document.getElementById('live-badge');
    if (!badge) return;
    const enVivo = chartDate === hoyLocal() && currentDevice && currentDevice.conectado;
    badge.classList.toggle('hidden', !enVivo);
}

function setChartDate(nuevaFecha) {
    if (!nuevaFecha || nuevaFecha > hoyLocal()) return;
    chartDate = nuevaFecha;
    syncDateControls();
    refreshCharts();
}

function changeChartDay(delta) {
    const d = parseLocalDate(chartDate);
    d.setDate(d.getDate() + delta);
    setChartDate(toLocalDateStr(d));
}

function goToToday() {
    setChartDate(hoyLocal());
}

function onChartDateChange() {
    const valor = document.getElementById('chart-date').value;
    if (!valor) {
        syncDateControls();
        return;
    }
    setChartDate(valor);
}

// =====================================================
// REGISTRAR PERRO
// =====================================================
let editingDogId = null;

async function openAddDogModal() {
    editingDogId = null;
    document.getElementById('dogNombre').value = '';
    document.getElementById('dogRaza').value = '';
    document.getElementById('dogEdad').value = '';
    document.getElementById('dogPeso').value = '';
    document.getElementById('dogModal').style.display = 'flex';
}
function closeDogModal() {
    document.getElementById('dogModal').style.display = 'none';
}
async function saveDogFromModal() {
    const nombre = document.getElementById('dogNombre').value;
    if (!nombre) return alert('Ponle nombre al perro');
    const raza = document.getElementById('dogRaza').value || 'Mestizo';
    const edad = parseInt(document.getElementById('dogEdad').value) || 1;
    const peso = parseFloat(document.getElementById('dogPeso').value) || 10.0;
    try {
        if (editingDogId) {
            await fetch(`${API_URL}/perros/${editingDogId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ nombre, raza, edad, peso })
            });
        } else {
            await fetch(`${API_URL}/perros`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ usuario_id: currentUser.id, nombre, raza, edad, peso })
            });
        }
        editingDogId = null;
        closeDogModal();
        loadDogs();
    } catch(e) { console.error(e); }
}

function editDog(id, nombreActual, razaActual, edadActual, pesoActual) {
    editingDogId = id;
    document.getElementById('dogNombre').value = nombreActual;
    document.getElementById('dogRaza').value = razaActual;
    document.getElementById('dogEdad').value = edadActual;
    document.getElementById('dogPeso').value = pesoActual;
    document.getElementById('dogModal').style.display = 'flex';
}
   

async function deleteDog(id, nombre) {
    if (!confirm(`¿Seguro que quieres eliminar a ${nombre}?`)) return;
    try {
        await fetch(`${API_URL}/perros/${id}`, { method: 'DELETE' });
        alert('Mascota eliminada 🗑️');
        if (selectedDogId === id) selectedDogId = null;
        loadDogs();
    } catch (err) {
        alert('No se pudo eliminar');
    }
}
