const SIM_TICK_MS = 100;
const CHART_UPDATE_MS = 500;
const CHART_UPDATE_EVERY_TICKS = Math.max(1, Math.round(CHART_UPDATE_MS / SIM_TICK_MS));
const HOVER_SYNC_TOLERANCE_MS = Math.round(CHART_UPDATE_MS * 1.5);
const WINDOW_SECONDS = 60;
const WINDOW_MS = WINDOW_SECONDS * 1000;

const appState = {
	config: {
		workers: 0,
		enqueueRate: 0,
		processingTimeMs: 0,
		enqueueRateJitterPct: 0,
		processingTimeJitterPct: 0
	},
	running: false,
	timerId: null,
	backlog: 0,
	chartAggregation: {
		tickCount: 0,
		enqueueRateSum: 0,
		throughputSum: 0,
		utilizationSum: 0,
		waitTimeSum: 0,
		totalTimeSum: 0,
		backlogLast: 0
	},
	elapsedMs: 0,
	charts: {},
	lastPointAtMs: null
};

function buildChart(containerId, title, yAxisTitle, valueDecimals = 2, yAxisMax = null, yAxisPlotLines = [], tooltipValueFormatter = null) {
	return Highcharts.chart(containerId, {
		chart: {
			type: 'spline',
			animation: false,
			styledMode: true
		},
		title: { text: null },
		accessibility: {
			description: title
		},
		credits: { enabled: false },
		legend: { enabled: false },
		time: { useUTC: false },
		xAxis: {
			type: 'datetime',
			tickLength: 0,
			labels: { enabled: false },
			crosshair: true,
			title: { text: null }
		},
		yAxis: {
			min: 0,
			max: yAxisMax ?? undefined,
			plotLines: yAxisPlotLines,
			title: { text: yAxisTitle }
		},
		tooltip: {
			headerFormat: '',
			formatter: function () {
				const formattedValue = typeof tooltipValueFormatter === 'function'
					? tooltipValueFormatter(this.y)
					: `${Highcharts.numberFormat(this.y, valueDecimals)} ${yAxisTitle}`;
				return `<b>${this.series.name}</b>: ${formattedValue}`;
			}
		},
		plotOptions: {
			series: {
				marker: { enabled: false },
				states: {
					hover: {
						enabled: false,
						halo: { size: 0 }
					}
				}
			}
		},
		series: [{
			name: title,
			data: []
		}]
	});
}

function resetChartAggregation() {
	appState.chartAggregation.tickCount = 0;
	appState.chartAggregation.enqueueRateSum = 0;
	appState.chartAggregation.throughputSum = 0;
	appState.chartAggregation.utilizationSum = 0;
	appState.chartAggregation.waitTimeSum = 0;
	appState.chartAggregation.totalTimeSum = 0;
	appState.chartAggregation.backlogLast = 0;
}

function getChartTimeMs() {
	return WINDOW_MS + appState.elapsedMs;
}

function applyFixedWindow(windowEndMs, redraw = false) {
	const windowStartMs = windowEndMs - WINDOW_MS;
	Object.values(appState.charts).forEach((chart) => {
		chart.xAxis[0].setExtremes(windowStartMs, windowEndMs, redraw, false);
	});
}

function initializeCharts() {
	appState.charts.enqueueRate = buildChart('enqueue_rate', 'Enqueue rate', 'jobs/s', 2);
	appState.charts.throughput = buildChart('throughput', 'Throughput', 'jobs/s', 2);
	appState.charts.utilization = buildChart('utilization', 'Utilization', '%', 1, null, [{ value: 100, className: 'threshold', zIndex: 1 }]);
	appState.charts.backlog = buildChart('backlog', 'Backlog', 'jobs', 0);
	appState.charts.waitTime = buildChart('wait_time', 'Wait time', 'ms', 2, null, [], formatTimeTooltipValue);
	appState.charts.totalTime = buildChart('total_time', 'Total time', 'ms', 2, null, [], formatTimeTooltipValue);
}

function getAllCharts() {
	return [
		appState.charts.enqueueRate,
		appState.charts.throughput,
		appState.charts.utilization,
		appState.charts.backlog,
		appState.charts.waitTime,
		appState.charts.totalTime
	].filter((chart) => Boolean(chart));
}

function getNearestPointByX(chart, targetX) {
	if (!chart || !chart.series || chart.series.length === 0) {
		return null;
	}

	const points = chart.series[0].points;
	if (!points || points.length === 0) {
		return null;
	}

	let nearestPoint = points[0];
	let nearestDistance = Math.abs(points[0].x - targetX);

	for (let index = 1; index < points.length; index += 1) {
		const point = points[index];
		const distance = Math.abs(point.x - targetX);
		if (distance < nearestDistance) {
			nearestPoint = point;
			nearestDistance = distance;
		}
	}

	return nearestPoint;
}

function clearSyncedHover() {
	getAllCharts().forEach((chart) => {
		chart.tooltip.hide(0);
		chart.xAxis[0].hideCrosshair();
		chart.pointer.reset(false, 0);
	});
}

function syncHoverFromChart(sourceChart, event) {
	if (!sourceChart || !event) {
		return;
	}

	const normalized = sourceChart.pointer.normalize(event);
	const sourcePoint = sourceChart.series[0].searchPoint(normalized, true);
	if (!sourcePoint) {
		clearSyncedHover();
		return;
	}

	getAllCharts().forEach((chart) => {
		const nearestPoint = getNearestPointByX(chart, sourcePoint.x);
		if (!nearestPoint) {
			chart.tooltip.hide(0);
			chart.xAxis[0].hideCrosshair();
			return;
		}

		const distance = Math.abs(nearestPoint.x - sourcePoint.x);
		if (distance > HOVER_SYNC_TOLERANCE_MS) {
			chart.tooltip.hide(0);
			chart.xAxis[0].hideCrosshair();
			return;
		}

		chart.tooltip.refresh(nearestPoint);
		chart.xAxis[0].drawCrosshair(null, nearestPoint);
	});
}

function bindSyncedHoverHandlers() {
	getAllCharts().forEach((chart) => {
		const container = chart.container;
		if (!container) {
			return;
		}

		const onMove = (event) => {
			syncHoverFromChart(chart, event);
		};

		container.addEventListener('mousemove', onMove);
		container.addEventListener('touchmove', onMove, { passive: true });
		container.addEventListener('mouseleave', clearSyncedHover);
		container.addEventListener('touchend', clearSyncedHover);
	});
}

function initializeTooltips() {
	const tooltipElements = document.querySelectorAll('[data-bs-toggle="tooltip"]');
	tooltipElements.forEach((element) => {
		new bootstrap.Tooltip(element);
	});
}

function toNumber(value) {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : 0;
}

function clampNonNegative(value) {
	if (!Number.isFinite(value) || value < 0) {
		return 0;
	}
	return value;
}

function formatTimeTooltipValue(valueMs) {
	const safeValueMs = clampNonNegative(valueMs);
	if (safeValueMs >= 60000) {
		return `${Highcharts.numberFormat(safeValueMs / 60000, 2)} min`;
	}

	if (safeValueMs >= 1000) {
		return `${Highcharts.numberFormat(safeValueMs / 1000, 2)} s`;
	}

	return `${Highcharts.numberFormat(safeValueMs, 2)} ms`;
}

function readConfigFromDom() {
	const workersInput = document.getElementById('workers');
	const enqueueRateInput = document.getElementById('queue_enqueue_rate');
	const processingTimeInput = document.getElementById('queue_processing_time');
	const enqueueRateJitterInput = document.getElementById('queue_enqueue_rate_jitter');
	const processingTimeJitterInput = document.getElementById('queue_processing_time_jitter');

	appState.config.workers = clampNonNegative(toNumber(workersInput?.value));
	appState.config.enqueueRate = clampNonNegative(toNumber(enqueueRateInput?.value));
	appState.config.processingTimeMs = clampNonNegative(toNumber(processingTimeInput?.value));
	appState.config.enqueueRateJitterPct = clampNonNegative(toNumber(enqueueRateJitterInput?.value));
	appState.config.processingTimeJitterPct = clampNonNegative(toNumber(processingTimeJitterInput?.value));
}

function sampleWithJitter(meanValue, jitterPct) {
	const safeMean = clampNonNegative(meanValue);
	if (safeMean === 0 || jitterPct <= 0) {
		return safeMean;
	}

	const jitterFactor = clampNonNegative(jitterPct) / 100;
	const randomOffset = (Math.random() * 2 - 1) * jitterFactor;
	return clampNonNegative(safeMean * (1 + randomOffset));
}

function pushPoint(chart, pointTimeMs, value) {
	const series = chart.series[0];
	const firstX = series.data.length > 0 ? series.data[0].x : pointTimeMs;
	const shouldShift = pointTimeMs - firstX > WINDOW_MS;
	series.addPoint([pointTimeMs, clampNonNegative(value)], false, shouldShift, false);
}

function calculateProcessCapacityJobsPerSecond(processingTimeMs) {
	const { workers } = appState.config;
	if (workers <= 0) {
		return 0;
	}

	if (processingTimeMs <= 0) {
		return Number.MAX_SAFE_INTEGER;
	}

	return workers / (processingTimeMs / 1000);
}

function computeQueueWaitMs(backlog, throughput, processingTimeMs) {
	if (throughput <= 0) {
		return backlog > 0 ? processingTimeMs : 0;
	}

	return clampNonNegative((backlog / throughput) * 1000);
}

function computeTotalTimeMs(queueWaitMs, processingTimeMs) {
	if (!Number.isFinite(queueWaitMs)) {
		return 0;
	}

	return clampNonNegative(queueWaitMs + processingTimeMs);
}

function tickSimulation() {
	const dtSeconds = SIM_TICK_MS / 1000;
	appState.elapsedMs += SIM_TICK_MS;

	const sampledEnqueueRate = sampleWithJitter(appState.config.enqueueRate, appState.config.enqueueRateJitterPct);
	const sampledProcessingTimeMs = sampleWithJitter(appState.config.processingTimeMs, appState.config.processingTimeJitterPct);
	const processCapacity = calculateProcessCapacityJobsPerSecond(sampledProcessingTimeMs);
	const utilizationRatio = processCapacity > 0 ? sampledEnqueueRate / processCapacity : 0;
	const utilizationPct = clampNonNegative(utilizationRatio) * 100;

	const enqueuedThisTick = sampledEnqueueRate * dtSeconds;
	appState.backlog += enqueuedThisTick;

	const processableThisTick = processCapacity * dtSeconds;
	const processedThisTick = Math.min(appState.backlog, processableThisTick);
	appState.backlog -= processedThisTick;
	appState.backlog = clampNonNegative(appState.backlog);

	const throughput = processedThisTick / dtSeconds;
	const queueWaitMs = computeQueueWaitMs(appState.backlog, throughput, sampledProcessingTimeMs);
	const totalTimeMs = computeTotalTimeMs(queueWaitMs, sampledProcessingTimeMs);
	appState.chartAggregation.tickCount += 1;
	appState.chartAggregation.enqueueRateSum += sampledEnqueueRate;
	appState.chartAggregation.throughputSum += throughput;
	appState.chartAggregation.utilizationSum += utilizationPct;
	appState.chartAggregation.waitTimeSum += Number.isFinite(queueWaitMs) ? queueWaitMs : 0;
	appState.chartAggregation.totalTimeSum += totalTimeMs;
	appState.chartAggregation.backlogLast = appState.backlog;

	if (appState.chartAggregation.tickCount < CHART_UPDATE_EVERY_TICKS) {
		return;
	}

	const nowMs = getChartTimeMs();
	appState.lastPointAtMs = nowMs;
	const pointCount = appState.chartAggregation.tickCount;
	const avgEnqueueRate = appState.chartAggregation.enqueueRateSum / pointCount;
	const avgThroughput = appState.chartAggregation.throughputSum / pointCount;
	const avgUtilization = appState.chartAggregation.utilizationSum / pointCount;
	const avgWaitTimeMs = appState.chartAggregation.waitTimeSum / pointCount;
	const avgTotalTimeMs = appState.chartAggregation.totalTimeSum / pointCount;
	const backlogLast = Math.round(appState.chartAggregation.backlogLast);
	resetChartAggregation();

	pushPoint(appState.charts.enqueueRate, nowMs, avgEnqueueRate);
	pushPoint(appState.charts.throughput, nowMs, avgThroughput);
	pushPoint(appState.charts.utilization, nowMs, avgUtilization);
	pushPoint(appState.charts.backlog, nowMs, backlogLast);
	pushPoint(appState.charts.waitTime, nowMs, avgWaitTimeMs);
	pushPoint(appState.charts.totalTime, nowMs, avgTotalTimeMs);
	applyFixedWindow(nowMs, false);

	appState.charts.enqueueRate.redraw(false);
	appState.charts.throughput.redraw(false);
	appState.charts.utilization.redraw(false);
	appState.charts.backlog.redraw(false);
	appState.charts.waitTime.redraw(false);
	appState.charts.totalTime.redraw(false);
}

function clearTimer() {
	if (appState.timerId !== null) {
		window.clearInterval(appState.timerId);
		appState.timerId = null;
	}
}

function updatePlayPauseButton() {
	const button = document.getElementById('play_pause_button');
	const icon = document.getElementById('play_pause_icon');
	const label = document.getElementById('play_pause_label');
	if (!icon) {
		return;
	}

	icon.classList.toggle('bi-play-fill', !appState.running);
	icon.classList.toggle('bi-pause-fill', appState.running);

	const text = appState.running ? 'Pause' : 'Play';
	if (label) {
		label.textContent = text;
	}
	if (button) {
		button.setAttribute('aria-label', text);
	}
}

function startSimulation() {
	if (appState.running) {
		return;
	}

	readConfigFromDom();
	applyFixedWindow(getChartTimeMs(), true);
	appState.running = true;
	appState.timerId = window.setInterval(tickSimulation, SIM_TICK_MS);
	updatePlayPauseButton();
}

function stopSimulation() {
	appState.running = false;
	clearTimer();
	updatePlayPauseButton();
}

function toggleSimulation() {
	if (appState.running) {
		stopSimulation();
		return;
	}

	startSimulation();
}

function resetCharts() {
	Object.values(appState.charts).forEach((chart) => {
		chart.series[0].setData([], false, false, false);
		chart.redraw(false);
	});
}

function resetSimulation() {
	stopSimulation();
	appState.backlog = 0;
	appState.elapsedMs = 0;
	appState.lastPointAtMs = null;
	resetChartAggregation();
	resetCharts();
	clearSyncedHover();
	applyFixedWindow(getChartTimeMs(), true);
}

function fastForwardSimulation(seconds = 30) {
	const safeSeconds = clampNonNegative(toNumber(seconds));
	if (safeSeconds <= 0) {
		return;
	}

	readConfigFromDom();
	const ticksToRun = Math.round((safeSeconds * 1000) / SIM_TICK_MS);
	for (let tick = 0; tick < ticksToRun; tick += 1) {
		tickSimulation();
	}
}

function onConfigChange() {
	readConfigFromDom();
}

function getSystemTheme() {
	if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
		return 'dark';
	}
	return 'light';
}

function getStoredTheme() {
	return localStorage.getItem('queuemulator-theme');
}

function saveTheme(theme) {
	localStorage.setItem('queuemulator-theme', theme);
}

function applyTheme(theme) {
	document.documentElement.setAttribute('data-bs-theme', theme);

	const isDark = theme === 'dark';
	const chartElements = [
		document.getElementById('enqueue_rate'),
		document.getElementById('throughput'),
		document.getElementById('utilization'),
		document.getElementById('backlog'),
		document.getElementById('wait_time'),
		document.getElementById('total_time')
	];

	chartElements.forEach((element) => {
		if (!element) {
			return;
		}
		element.classList.toggle('highcharts-dark', isDark);
		element.classList.toggle('highcharts-light', !isDark);
	});
}

function initializeTheme() {
	const storedTheme = getStoredTheme();
	const theme = storedTheme || getSystemTheme();
	applyTheme(theme);
	updateDarkModeButton();
}

function updateDarkModeButton() {
	const button = document.getElementById('dark_mode_icon')?.closest('button');
	const icon = document.getElementById('dark_mode_icon');
	if (!icon) {
		return;
	}

	const currentTheme = document.documentElement.getAttribute('data-bs-theme');
	const darkMode = currentTheme === 'dark';
	icon.classList.toggle('bi-sun-fill', darkMode);
	icon.classList.toggle('bi-moon-fill', !darkMode);
	if (button) {
		button.setAttribute('aria-label', darkMode ? 'Switch to light mode' : 'Switch to dark mode');
	}
}

function toggleDarkMode() {
	const html = document.documentElement;
	const currentTheme = html.getAttribute('data-bs-theme');
	const nextTheme = currentTheme === 'dark' ? 'light' : 'dark';

	saveTheme(nextTheme);
	applyTheme(nextTheme);
	updateDarkModeButton();

	Object.values(appState.charts).forEach((chart) => {
		chart.redraw();
	});
}

function updateNavbarScrolledState() {
	const navbar = document.getElementById('navbar');
	if (!navbar) {
		return;
	}

	navbar.classList.toggle('shadow-sm', window.scrollY > 0);
}

function initializeNavbarShadow() {
	updateNavbarScrolledState();
	window.addEventListener('scroll', updateNavbarScrolledState, { passive: true });
}

function initializeApp() {
	initializeTheme();
	initializeCharts();
	bindSyncedHoverHandlers();
	initializeTooltips();
	initializeNavbarShadow();
	applyFixedWindow(getChartTimeMs(), true);
	resetChartAggregation();
	onConfigChange();
	updatePlayPauseButton();
}

window.startSimulation = startSimulation;
window.stopSimulation = stopSimulation;
window.toggleSimulation = toggleSimulation;
window.resetSimulation = resetSimulation;
window.fastForwardSimulation = fastForwardSimulation;
window.onConfigChange = onConfigChange;
window.toggleDarkMode = toggleDarkMode;

initializeApp();
