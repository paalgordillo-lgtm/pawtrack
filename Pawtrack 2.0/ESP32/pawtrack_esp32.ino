#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>

// =====================================
// CONFIGURACIÓN DE WIFI
// =====================================

const char* ssid = "NOMBRE_DE_TU_WIFI";
const char* password = "CONTRASENA_WIFI";

// =====================================
// CONFIGURACIÓN DEL SERVIDOR
// =====================================

// Dirección donde el ESP32 envía los datos (termina siempre en /api/telemetria).
//
//  - Publicado en Railway:  "https://TU-APP.up.railway.app/api/telemetria"
//  - Pruebas en tu red:     "http://192.168.1.100:3000/api/telemetria"
//    (usa la IP local de la computadora donde corre "node server.js")
const char* servidor = "https://TU-APP.up.railway.app/api/telemetria";

// Clave del dispositivo. Debe ser IGUAL a la variable DEVICE_API_KEY que configures
// en Railway. Si no definiste DEVICE_API_KEY en el servidor, puedes dejarla como está.
const char* apiKey = "PON_AQUI_TU_DEVICE_API_KEY";

// Código del collar. DEBE existir en la tabla "dispositivos" (columna "codigo"),
// porque el servidor lo usa para saber a qué perro pertenecen los datos
// y a qué dispositivo corresponde la batería.
const char* codigoCollar = "PT-001";

// Cada cuántos milisegundos se envían datos.
// El servidor marca el collar como "Desconectado" si pasan más de 90 s sin recibir nada.
const unsigned long INTERVALO_ENVIO_MS = 30000;

// =====================================
// MODO SIMULACIÓN
// =====================================

// true  = genera temperatura, pulso, actividad y batería de prueba
//         (útil para ver las gráficas funcionando sin sensores conectados).
// false = usa las lecturas reales (completa leerTemperatura() y leerPulso()).
const bool MODO_SIMULACION = true;

// =====================================
// LECTURA DE BATERÍA (LiPo 3.7 V)
// =====================================

// Pin analógico conectado al divisor de voltaje de la batería.
// Divisor recomendado: 100k + 100k (la mitad del voltaje llega al pin).
const int PIN_BATERIA = 4;

// Factor del divisor: con 100k/100k el voltaje real es el doble del leído.
const float FACTOR_DIVISOR = 2.0;

// Tabla aproximada de descarga de una LiPo de 1 celda: voltaje -> porcentaje
const int PUNTOS_BATERIA = 11;
const float TABLA_VOLTAJE[PUNTOS_BATERIA] = {4.20, 4.10, 4.00, 3.92, 3.85, 3.79, 3.74, 3.70, 3.65, 3.55, 3.30};
const int   TABLA_PORCENTAJE[PUNTOS_BATERIA] = {100,  90,   80,   70,   60,   50,   40,   30,   20,   10,    0};

// Variable usada solo en simulación
float bateriaSimulada = 100.0;

// Devuelve el voltaje real de la batería en voltios (promedio de 16 lecturas)
float leerVoltajeBateria() {
    uint32_t suma = 0;
    for (int i = 0; i < 16; i++) {
        suma += analogReadMilliVolts(PIN_BATERIA);
        delay(2);
    }
    float milivoltsPin = suma / 16.0;
    return (milivoltsPin * FACTOR_DIVISOR) / 1000.0;
}

// Convierte el voltaje en porcentaje (0-100) interpolando la tabla de descarga
int voltajeAPorcentaje(float voltaje) {
    if (voltaje >= TABLA_VOLTAJE[0]) return 100;
    if (voltaje <= TABLA_VOLTAJE[PUNTOS_BATERIA - 1]) return 0;

    for (int i = 0; i < PUNTOS_BATERIA - 1; i++) {
        if (voltaje <= TABLA_VOLTAJE[i] && voltaje > TABLA_VOLTAJE[i + 1]) {
            float rango = TABLA_VOLTAJE[i] - TABLA_VOLTAJE[i + 1];
            float avance = (voltaje - TABLA_VOLTAJE[i + 1]) / rango;
            return (int)round(TABLA_PORCENTAJE[i + 1] + avance * (TABLA_PORCENTAJE[i] - TABLA_PORCENTAJE[i + 1]));
        }
    }
    return 0;
}

int leerBateria() {
    if (MODO_SIMULACION) {
        // Baja un poco en cada envío y vuelve a 100 al llegar a 5 (como si se recargara)
        bateriaSimulada -= 0.3;
        if (bateriaSimulada < 5) bateriaSimulada = 100;
        return (int)bateriaSimulada;
    }
    return voltajeAPorcentaje(leerVoltajeBateria());
}

// =====================================
// LECTURA DE SENSORES
// =====================================

float leerTemperatura() {
    if (MODO_SIMULACION) {
        // Entre 37.8 y 39.2 °C
        return 37.8 + (random(0, 15) / 10.0);
    }

    // TODO: sustituir por la lectura real del sensor de temperatura
    // (ejemplo: DS18B20, MLX90614, etc.)
    return 0.0;
}

int leerPulso() {
    if (MODO_SIMULACION) {
        // Entre 70 y 130 BPM
        return random(70, 131);
    }

    // TODO: sustituir por la lectura real del sensor de pulso (ejemplo: MAX30102).
    // Un valor de 0 significa "sin lectura" y la gráfica no lo dibuja.
    return 0;
}

const char* leerActividad() {
    if (MODO_SIMULACION) {
        const char* estados[] = {"Reposo", "Caminando", "Corriendo"};
        return estados[random(0, 3)];
    }

    // TODO: sustituir por la lectura del acelerómetro
    return "sin_dato";
}

// =====================================
// CONEXIÓN WIFI
// =====================================

void conectarWiFi() {

    WiFi.mode(WIFI_STA);
    WiFi.begin(ssid, password);

    Serial.print("Conectando a WiFi");

    int intentos = 0;
    while (WiFi.status() != WL_CONNECTED && intentos < 40) {
        delay(500);
        Serial.print(".");
        intentos++;
    }

    if (WiFi.status() == WL_CONNECTED) {
        Serial.println("\nWiFi conectado");
        Serial.print("IP del ESP32: ");
        Serial.println(WiFi.localIP());
    } else {
        Serial.println("\nNo se pudo conectar a WiFi, se reintentará en el siguiente ciclo");
    }
}

// =====================================
// ENVIAR INFORMACIÓN
// =====================================

void enviarDatos() {

    if (WiFi.status() != WL_CONNECTED) {
        Serial.println("WiFi desconectado, reconectando...");
        conectarWiFi();
        if (WiFi.status() != WL_CONNECTED) return;
    }

    HTTPClient http;
    WiFiClient clienteNormal;
    WiFiClientSecure clienteSeguro;

    // Si la dirección empieza con https se usa conexión segura (Railway)
    if (strncmp(servidor, "https", 5) == 0) {
        clienteSeguro.setInsecure();   // no valida el certificado (suficiente para este proyecto)
        http.begin(clienteSeguro, servidor);
    } else {
        http.begin(clienteNormal, servidor);
    }

    http.setTimeout(10000);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Device-Key", apiKey);

    // Crear documento JSON con los nombres de campo que espera server.js
    StaticJsonDocument<512> datos;

    datos["codigo_dispositivo"] = codigoCollar;
    datos["bateria"] = leerBateria();      // % real de ESTE collar
    datos["temperatura"] = leerTemperatura();
    datos["pulso"] = leerPulso();
    datos["actividad"] = leerActividad();

    // Ejemplo GPS
    // Sustituir por las coordenadas recibidas del módulo GPS.
    datos["latitud"] = 17.76;
    datos["longitud"] = -92.59;

    // Convertir JSON a texto
    String contenido;
    serializeJson(datos, contenido);

    Serial.print("Enviando: ");
    Serial.println(contenido);

    // Enviar información al servidor
    int respuesta = http.POST(contenido);

    Serial.print("Código de respuesta: ");
    Serial.println(respuesta);

    if (respuesta > 0) {
        Serial.println(http.getString());
    }

    http.end();
}

// =====================================
// CONFIGURACIÓN INICIAL
// =====================================

void setup() {

    Serial.begin(115200);

    // Rango completo del ADC para leer hasta ~3.3 V en el pin de la batería
    analogSetPinAttenuation(PIN_BATERIA, ADC_11db);

    conectarWiFi();
}

// =====================================
// PROGRAMA PRINCIPAL
// =====================================

void loop() {

    enviarDatos();

    delay(INTERVALO_ENVIO_MS);
}
