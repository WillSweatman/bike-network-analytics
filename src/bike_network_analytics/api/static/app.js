const dateInput = document.getElementById("date");
const prevButton = document.getElementById("prev-day");
const nextButton = document.getElementById("next-day");
const result = document.getElementById("result");
const errorBox = document.getElementById("error");

const GOOD_ERROR_PERCENT = 10;

async function loadDateRange() {
    const response = await fetch("/api/health");
    const health = await response.json();
    dateInput.min = health.min_date;
    dateInput.max = health.max_date;
    dateInput.value = health.max_date;
    document.getElementById("build-info").textContent =
        `Release: ${health.version} · commit ${health.commit}`;
    updateStepButtons();
}

// Dates are handled as UTC so daylight saving never shifts the day.
function shiftDate(isoDate, days) {
    const date = new Date(`${isoDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

function updateStepButtons() {
    prevButton.disabled = !dateInput.value || dateInput.value <= dateInput.min;
    nextButton.disabled = !dateInput.value || dateInput.value >= dateInput.max;
}

function showError(message) {
    result.hidden = true;
    errorBox.hidden = false;
    errorBox.textContent = message;
}

function describeError(predicted, actual) {
    if (actual === 0) {
        return { text: "", close: false };
    }
    const percent = ((predicted - actual) / actual) * 100;
    const direction = percent >= 0 ? "over" : "under";
    return {
        text: `${Math.abs(percent).toFixed(1)}% ${direction}`,
        close: Math.abs(percent) <= GOOD_ERROR_PERCENT,
    };
}

function showResult(forecast) {
    errorBox.hidden = true;
    result.hidden = false;

    const predicted = Math.round(forecast.predicted_hires);
    document.getElementById("result-date").textContent = new Date(
        `${forecast.date}T00:00:00Z`
    ).toLocaleDateString("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
    });
    document.getElementById("predicted-hires").textContent = predicted.toLocaleString("en-GB");
    document.getElementById("actual-hires").textContent = forecast.actual_hires.toLocaleString(
        "en-GB"
    );

    const delta = document.getElementById("error-delta");
    const { text, close } = describeError(predicted, forecast.actual_hires);
    delta.textContent = text;
    delta.className = `delta ${close ? "close" : "far"}`;

    document.getElementById("temperature").textContent = `${forecast.temperature_c}°C`;
    document.getElementById("precipitation").textContent = `${forecast.precipitation_mm} mm`;
    document.getElementById("weather-condition").textContent = forecast.weather_condition;
    document.getElementById("is-bank-holiday").textContent = forecast.is_bank_holiday
        ? "Yes"
        : "No";
}

async function loadForecast() {
    updateStepButtons();
    if (!dateInput.value) {
        return;
    }
    try {
        const response = await fetch(`/api/forecast?date=${dateInput.value}`);
        const body = await response.json();
        if (!response.ok) {
            showError(body.detail);
            return;
        }
        showResult(body);
    } catch {
        showError("Could not reach the forecast service. Please try again.");
    }
}

prevButton.addEventListener("click", () => {
    dateInput.value = shiftDate(dateInput.value, -1);
    loadForecast();
});

nextButton.addEventListener("click", () => {
    dateInput.value = shiftDate(dateInput.value, 1);
    loadForecast();
});

dateInput.addEventListener("change", loadForecast);

loadDateRange().then(loadForecast);
