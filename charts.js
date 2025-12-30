// Import dependencies
import { getSetting, fetchData, loadSettings } from './api.js';
import { formatCurrency, getDayBoundaries, getBusinessDayForDate } from './utils.js';
import { showStockMovementDetails, showTransactionDetails } from './modals.js';
import { loadProfitabilityPeriod, initializeCostBreakdownChart } from './profitability.js';
import { initializeReconciliation } from './reconciliation.js';




let trendData = [];
let salesTrendMode = 'rolling'; // 'rolling', 'average', or 'absolute'

let salesChart;
let topProductsChart;
let topRevenueChart;
let highMarginChart;
let lowMarginChart;
let profitabilityChart;

// Global variables for product table
let allProductData = [];
let currentFilters = {
    status: 'all',
    sortBy: 'name-asc',
    search: ''
};

function setSalesTrendMode(newMode) {
    salesTrendMode = newMode;
}

async function loadKpiCards() {
    console.log('Loading KPI cards...');

    // Check if day start time is 00:00 (midnight)
    const dayStartTime = await getSetting('dashboard', 'day_start_time') || '00:00';
    const [hours, minutes] = dayStartTime.split(':').map(Number);

    console.log('Day start time:', dayStartTime, 'hours:', hours, 'minutes:', minutes);

    if (hours === 0 && minutes === 0) {
        // Use original logic for 00:00 to maintain exact compatibility
        console.log('Using 00:00 logic');
        const kpiQueries = [
            fetchData("SELECT SUM(payment_amount) as val FROM ospos_sales_payments WHERE DATE(payment_time) = CURDATE()"),
            fetchData("SELECT SUM(payment_amount) as val FROM ospos_sales_payments WHERE payment_time >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)"),
            fetchData("SELECT SUM(payment_amount) as val FROM ospos_sales_payments WHERE payment_time >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)"),
            fetchData("SELECT COUNT(DISTINCT sale_id) as val FROM ospos_sales_payments WHERE payment_time >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)")
        ];
        const [today, weekly, monthly, transactions] = await Promise.all(kpiQueries);
        console.log('KPI results (00:00):', { today: today[0]?.val, weekly: weekly[0]?.val, monthly: monthly[0]?.val, transactions: transactions[0]?.val });
        document.getElementById('today-sales').textContent = formatCurrency(today[0]?.val);
        document.getElementById('weekly-sales').textContent = formatCurrency(weekly[0]?.val);
        document.getElementById('monthly-sales').textContent = formatCurrency(monthly[0]?.val);
        document.getElementById('total-transactions').textContent = transactions[0]?.val || 0;
    } else {
        // Use optimized business day logic - single query with client-side partitioning
        const monthAgoBoundaries = await getDayBoundaries(-30);

        // Query all payments for the last 30 business days
        const sql = `SELECT payment_time, payment_amount, sale_id FROM ospos_sales_payments WHERE payment_time >= '${monthAgoBoundaries.start}' ORDER BY payment_time ASC`;
        const allPayments = await fetchData(sql);

        // Calculate boundaries
        const todayBoundaries = await getDayBoundaries(0);
        const weekAgoBoundaries = await getDayBoundaries(-7);

        // Partition payments by time periods
        let todaySales = 0;
        let weeklySales = 0;
        let monthlySales = 0;
        const monthlyTransactions = new Set();

        for (const payment of allPayments) {
            const paymentDate = new Date(payment.payment_time);
            const amount = parseFloat(payment.payment_amount || 0);

            // Monthly (all payments in range)
            monthlySales += amount;
            monthlyTransactions.add(payment.sale_id);

            // Weekly (payments >= week boundary)
            if (paymentDate >= new Date(weekAgoBoundaries.start)) {
                weeklySales += amount;
            }

            // Today (payments in today's business day)
            if (paymentDate >= new Date(todayBoundaries.start) && paymentDate < new Date(todayBoundaries.end)) {
                todaySales += amount;
            }
        }

        document.getElementById('today-sales').textContent = formatCurrency(todaySales);
        document.getElementById('weekly-sales').textContent = formatCurrency(weeklySales);
        document.getElementById('monthly-sales').textContent = formatCurrency(monthlySales);
        document.getElementById('total-transactions').textContent = monthlyTransactions.size || 0;
    }
}

function renderSalesTable(data) {
    const tbody = document.getElementById('sales-table-body');
    if (!tbody) return;
    tbody.innerHTML = data.map(item => {
        const date = new Date(item.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
        const sales = formatCurrency(item.daily_sales);
        const transactions = item.transaction_count;
        const average = item.transaction_count > 0 ? formatCurrency(item.daily_sales / item.transaction_count) : formatCurrency(0);
        return `<tr><td>${date}</td><td>${sales}</td><td>${transactions}</td><td>${average}</td></tr>`;
    }).join('');
}

async function loadSalesTrend(days) {
    document.querySelectorAll('#chart-7days, #chart-30days, #chart-90days, #chart-365days').forEach(btn => btn.classList.remove('active'));
    document.getElementById(`chart-${days}days`).classList.add('active');

    let rawData;

    // For 00:00 (midnight), use the original logic to maintain compatibility
    const dayStartTime = await getSetting('dashboard', 'day_start_time') || '00:00';
    const [hours, minutes] = dayStartTime.split(':').map(Number);

    // Get the date range - fetch extra days for rolling calculations
    const endBoundary = await getDayBoundaries(0);
    const extendedDays = days + Math.max(7, Math.floor(days / 2)); // Extra days for rolling windows
    const startBoundary = await getDayBoundaries(-extendedDays);

    // Query all raw data for the extended period
    const sql = `SELECT payment_time, payment_amount, sale_id FROM ospos_sales_payments WHERE payment_time >= '${startBoundary.start}' AND payment_time < '${endBoundary.end}' ORDER BY payment_time ASC`;
    const rawPayments = await fetchData(sql);

    // Group payments by business day
    const businessDayGroups = {};

    for (const payment of rawPayments) {
        const paymentDate = new Date(payment.payment_time);
        const businessDay = getBusinessDayForDate(paymentDate, hours, minutes);
        const dayKey = businessDay.toISOString().slice(0, 10);

        if (!businessDayGroups[dayKey]) {
            businessDayGroups[dayKey] = {
                date: dayKey,
                sales: 0,
                transactions: new Set()
            };
        }

        businessDayGroups[dayKey].sales += parseFloat(payment.payment_amount || 0);
        businessDayGroups[dayKey].transactions.add(payment.sale_id);
    }

    // Convert to sorted array
    const allDayData = Object.values(businessDayGroups)
        .map(group => ({
            date: group.date,
            daily_sales: group.sales,
            transaction_count: group.transactions.size
        }))
        .sort((a, b) => a.date.localeCompare(b.date));

    // For rolling calculations, use all available data
    rawData = allDayData;

    // For display, keep only the last N days
    trendData = allDayData.slice(-days);

    // Processed trendData is ready

    let chartData;
    if (salesTrendMode === 'rolling') {
        // Create a map of daily data for easy rolling sum calculation
        const dailyMap = {};
        rawData.forEach(item => {
            dailyMap[item.date] = {
                sales: parseFloat(item.daily_sales || 0),
                transactions: parseInt(item.transaction_count || 0)
            };
        });

        // Compute rolling window sums - each point is sum of N consecutive days ending on current
        const rollingData = [];
        const dates = Object.keys(dailyMap).sort();

        // Calculate rolling sums for all days that have enough history (at least N days)
        const startIndex = days - 1; // Need at least N-1 previous days

        for (let i = startIndex; i < dates.length; i++) {
            const currentDate = dates[i];
            let rollingSales = 0;
            let rollingTransactions = 0;

            // Sum exactly N days: from (i - days + 1) to i inclusive
            for (let j = i - days + 1; j <= i; j++) {
                const date = dates[j];
                if (dailyMap[date]) {
                    rollingSales += dailyMap[date].sales;
                    rollingTransactions += dailyMap[date].transactions;
                }
            }

            rollingData.push({
                date: currentDate,
                daily_sales: rollingSales.toFixed(2),
                transaction_count: rollingTransactions
            });
        }

        // For chart display, keep only the last N rolling sums
        chartData = rollingData.slice(-days);
    } else if (salesTrendMode === 'average') {
        // Create a map of daily data for easy rolling average calculation
        const dailyMap = {};
        rawData.forEach(item => {
            dailyMap[item.date] = {
                sales: parseFloat(item.daily_sales || 0),
                transactions: parseInt(item.transaction_count || 0)
            };
        });

        // Compute rolling window averages for the last N days
        const rollingData = [];
        const dates = Object.keys(dailyMap).sort();
        const startIndex = Math.max(0, dates.length - days);

        for (let i = startIndex; i < dates.length; i++) {
            const currentDate = dates[i];
            let rollingSales = 0;
            let rollingTransactions = 0;
            let count = 0;

            // Sum the previous N days (including current day)
            for (let j = Math.max(0, i - days + 1); j <= i; j++) {
                const date = dates[j];
                rollingSales += dailyMap[date].sales;
                rollingTransactions += dailyMap[date].transactions;
                count++;
            }

            // Calculate averages
            const avgSales = count > 0 ? rollingSales / count : 0;
            const avgTransactions = count > 0 ? rollingTransactions / count : 0;

            rollingData.push({
                date: currentDate,
                daily_sales: avgSales.toFixed(2),
                transaction_count: Math.round(avgTransactions)
            });
        }
        chartData = rollingData;
    } else {
        // Absolute mode: use raw daily data
        chartData = trendData.map(item => ({
            date: item.date,
            daily_sales: parseFloat(item.daily_sales || 0).toFixed(2),
            transaction_count: parseInt(item.transaction_count || 0)
        }));
    }

    renderSalesChart(chartData, days);
    renderSalesTable(trendData);
}

async function loadProductAnalytics() {
    const queries = [
        fetchData("SELECT COUNT(*) as val FROM ospos_items WHERE deleted = 0"),
        fetchData(`SELECT COUNT(*) as val FROM ospos_items i JOIN ospos_item_quantities iq ON i.item_id = iq.item_id WHERE iq.quantity <= i.reorder_level AND i.deleted = 0 AND iq.quantity > 0`),
        fetchData(`SELECT COUNT(*) as val FROM ospos_items i JOIN ospos_item_quantities iq ON i.item_id = iq.item_id WHERE iq.quantity <= 0 AND i.deleted = 0`),
        fetchData("SELECT COUNT(DISTINCT category) as val FROM ospos_items WHERE deleted = 0"),
        fetchData(`
            SELECT 
                i.name, iq.quantity as stock_level, i.reorder_level,
                SUM(IFNULL(si.quantity_purchased, 0)) as quantity_sold,
                SUM(IFNULL(si.item_unit_price, 0) * IFNULL(si.quantity_purchased, 0) * (1 - IFNULL(si.discount, 0) / 100)) as revenue,
                IF(IFNULL(i.unit_price, 0) = 0, 0, ((IFNULL(i.unit_price, 0) - IFNULL(i.cost_price, 0)) / i.unit_price) * 100) as margin_percent
            FROM ospos_items i
            LEFT JOIN ospos_sales_items si ON i.item_id = si.item_id
            LEFT JOIN ospos_item_quantities iq ON i.item_id = iq.item_id
            WHERE i.deleted = 0 AND i.name IS NOT NULL AND i.name != ''
            GROUP BY i.item_id, i.name, iq.quantity, i.reorder_level, i.unit_price, i.cost_price
            ORDER BY revenue DESC
        `)
    ];
    const [totalProducts, lowStock, outOfStock, categories, productPerformance] = await Promise.all(queries);
    document.getElementById('total-products').textContent = totalProducts[0]?.val || 0;
    document.getElementById('low-stock-items').textContent = lowStock[0]?.val || 0;
    document.getElementById('out-of-stock-items').textContent = outOfStock[0]?.val || 0;
    document.getElementById('total-categories').textContent = categories[0]?.val || 0;
    const validProducts = productPerformance.filter(p => p.quantity_sold > 0);
    const topByQuantity = [...validProducts].sort((a, b) => b.quantity_sold - a.quantity_sold).slice(0, 10);
    const topByRevenue = [...validProducts].sort((a, b) => b.revenue - a.revenue).slice(0, 10);
    const productsWithMargin = validProducts.filter(p => p.margin_percent !== null && isFinite(p.margin_percent));
    const highMargin = [...productsWithMargin].sort((a, b) => b.margin_percent - a.margin_percent).slice(0, 10);
    const lowMargin = [...productsWithMargin].sort((a, b) => a.margin_percent - b.margin_percent).slice(0, 10);
    renderTopProductsChart(topByQuantity);
    renderTopRevenueChart(topByRevenue);
    renderHighMarginChart(highMargin);
    renderLowMarginChart(lowMargin);
    populateProductTable(productPerformance);
    
    // Add chart click handlers
    setTimeout(() => {
        if (topProductsChart) {
            topProductsChart.updateOptions({
                chart: {
                    events: {
                        dataPointSelection: function(event, chartContext, config) {
                            const productName = config.w.config.xaxis.categories[config.dataPointIndex];
                            showStockMovementDetails(productName);
                        }
                    }
                }
            });
        }
        if (topRevenueChart) {
            topRevenueChart.updateOptions({
                chart: {
                    events: {
                        dataPointSelection: function(event, chartContext, config) {
                            const productName = config.w.config.xaxis.categories[config.dataPointIndex];
                            showStockMovementDetails(productName);
                        }
                    }
                }
            });
        }
        if (highMarginChart) {
            highMarginChart.updateOptions({
                chart: {
                    events: {
                        dataPointSelection: function(event, chartContext, config) {
                            const productName = config.w.config.xaxis.categories[config.dataPointIndex];
                            showStockMovementDetails(productName);
                        }
                    }
                }
            });
        }
        if (lowMarginChart) {
            lowMarginChart.updateOptions({
                chart: {
                    events: {
                        dataPointSelection: function(event, chartContext, config) {
                            const productName = config.w.config.xaxis.categories[config.dataPointIndex];
                            showStockMovementDetails(productName);
                        }
                    }
                }
            });
        }
    }, 100);
}

function renderSalesChart(data, period) {
    const periodLabel = period === 7 ? '7-Day' : period === 30 ? '30-Day' : period === 90 ? '90-Day' : '365-Day';
    let seriesName, transactionsName, yAxisTitle, transactionsYAxisTitle;

    if (salesTrendMode === 'rolling') {
        seriesName = `${periodLabel} Rolling Sales`;
        transactionsName = `${periodLabel} Rolling Transactions`;
        yAxisTitle = `${periodLabel} Rolling Sales Amount (KES)`;
        transactionsYAxisTitle = `${periodLabel} Rolling Transactions`;
    } else if (salesTrendMode === 'average') {
        seriesName = `${periodLabel} Rolling Avg Sales`;
        transactionsName = `${periodLabel} Rolling Avg Transactions`;
        yAxisTitle = `${periodLabel} Rolling Avg Sales Amount (KES)`;
        transactionsYAxisTitle = `${periodLabel} Rolling Avg Transactions`;
    } else {
        seriesName = `${periodLabel} Daily Sales`;
        transactionsName = `${periodLabel} Daily Transactions`;
        yAxisTitle = `${periodLabel} Daily Sales Amount (KES)`;
        transactionsYAxisTitle = `${periodLabel} Daily Transactions`;
    }

    // Validate data before rendering
    if (!data || !Array.isArray(data) || data.length === 0) {
        return;
    }

    const chartData = data.map(item => ({
        x: new Date(item.date).getTime(),
        y: parseFloat(item.daily_sales || 0)
    }));

    const transactionData = data.map(item => ({
        x: new Date(item.date).getTime(),
        y: parseInt(item.transaction_count || 0)
    }));

    const options = {
        series: [{ name: seriesName, type: 'bar', data: chartData }, { name: transactionsName, type: 'line', data: transactionData }],
        chart: { height: 350, type: 'line', stacked: false, toolbar: { show: false }, events: { dataPointSelection: function(event, chartContext, config) { if (config.dataPointIndex !== -1) { const selectedDate = data[config.dataPointIndex].date; (async () => { await showTransactionDetails({ type: 'day', date: selectedDate }); })(); } } } },
        stroke: { curve: 'smooth', width: [0, 3] },
        colors: ['#007bff', '#28a745'],
        xaxis: { type: 'datetime', labels: { format: 'MMM dd' } },
        yaxis: [{ title: { text: yAxisTitle }, labels: { formatter: function(value) { return Math.round(value).toLocaleString('en-US'); } } }, { opposite: true, title: { text: transactionsYAxisTitle } }],
        tooltip: { shared: true, intersect: false, x: { format: 'dd MMM yyyy' }, y: { formatter: function(value, { seriesIndex }) { if (seriesIndex === 0) { return 'KES ' + parseFloat(value).toLocaleString('en-US', { minimumFractionDigits: 2 }); } return value; } } },
        legend: { position: 'top' }
    };

    try {
        if (salesChart) salesChart.destroy();
        salesChart = new ApexCharts(document.querySelector("#sales-chart"), options);
        salesChart.render();
    } catch (error) {
        console.error('Error rendering sales chart:', error);
    }
}

function renderTopProductsChart(data) {
    const options = { series: [{ name: 'Quantity Sold', data: data.map(d => parseFloat(d.quantity_sold)) }], chart: { type: 'bar', height: 300, toolbar: { show: false } }, plotOptions: { bar: { horizontal: true, barHeight: '70%', borderRadius: 4 } }, colors: ['#28a745'], xaxis: { categories: data.map(d => d.name) }, tooltip: { y: { formatter: (val) => `${parseFloat(val).toFixed(1)} units` } } };
    if (topProductsChart) topProductsChart.destroy();
    topProductsChart = new ApexCharts(document.querySelector("#top-products-chart"), options);
    topProductsChart.render();
}

function renderTopRevenueChart(data) {
    const options = { series: [{ name: 'Revenue', data: data.map(d => parseFloat(d.revenue).toFixed(2)) }], chart: { type: 'bar', height: 300, toolbar: { show: false } }, plotOptions: { bar: { horizontal: true, barHeight: '70%', borderRadius: 4 } }, colors: ['#17a2b8'], xaxis: { categories: data.map(d => d.name) }, tooltip: { y: { formatter: (val) => formatCurrency(val) } } };
    if (topRevenueChart) topRevenueChart.destroy();
    topRevenueChart = new ApexCharts(document.querySelector("#top-revenue-chart"), options);
    topRevenueChart.render();
}

function renderHighMarginChart(data) {
    const options = { series: [{ name: 'Margin %', data: data.map(d => parseFloat(d.margin_percent).toFixed(1)) }], chart: { type: 'bar', height: 300, toolbar: { show: false } }, plotOptions: { bar: { horizontal: true, barHeight: '70%', borderRadius: 4 } }, colors: ['#007bff'], xaxis: { categories: data.map(d => d.name) }, tooltip: { y: { formatter: (val) => `${val}%` } } };
    if (highMarginChart) highMarginChart.destroy();
    highMarginChart = new ApexCharts(document.querySelector("#high-margin-chart"), options);
    highMarginChart.render();
}

function renderLowMarginChart(data) {
    const options = { series: [{ name: 'Margin %', data: data.map(d => parseFloat(d.margin_percent).toFixed(1)) }], chart: { type: 'bar', height: 300, toolbar: { show: false } }, plotOptions: { bar: { horizontal: true, barHeight: '70%', borderRadius: 4 } }, colors: ['#ffc107'], xaxis: { categories: data.map(d => d.name) }, tooltip: { y: { formatter: (val) => `${val}%` } } };
    if (lowMarginChart) lowMarginChart.destroy();
    lowMarginChart = new ApexCharts(document.querySelector("#low-margin-chart"), options);
    lowMarginChart.render();
}

function renderProfitabilityChart(data) {
    const options = {
        series: [
            { name: 'Revenue', type: 'bar', data: data.map(d => parseFloat(d.revenue || 0)) },
            { name: 'Gross Margin', type: 'line', yaxis: 1, data: data.map(d => {
                const rev = parseFloat(d.revenue || 0);
                const prof = parseFloat(d.revenue || 0) - parseFloat(d.cogs || 0);
                return rev > 0 ? (prof / rev * 100) : 0;
            }) },
            { name: 'Profit', type: 'bar', data: data.map(d => parseFloat(d.revenue || 0) - parseFloat(d.cogs || 0)) }
        ],
        chart: { height: 350, type: 'line', toolbar: { show: false } },
        plotOptions: { bar: { horizontal: false, columnWidth: '55%', endingShape: 'rounded' } },
        stroke: { width: [0, 3, 0] },
        dataLabels: { enabled: false },
        colors: ['#007bff', '#ffc107', '#28a745'],
        xaxis: { categories: data.map(d => new Date(d.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })) },
        yaxis: [
            { title: { text: 'Amount (KES)' }, labels: { formatter: (val) => formatCurrency(val) } },
            { opposite: true, title: { text: 'Gross Margin (%)' }, labels: { formatter: (val) => val.toFixed(1) + '%' } },
        ],
        tooltip: { shared: true, intersect: false, y: { formatter: (val, { seriesIndex }) => seriesIndex === 1 ? val.toFixed(1) + '%' : formatCurrency(val) } },
        legend: { position: 'top' }
    };
    if (profitabilityChart) profitabilityChart.destroy();
    profitabilityChart = new ApexCharts(document.querySelector("#profitability-chart"), options);
    profitabilityChart.render();
}

// Customer Insights Charts
function initializeCustomerSegmentChart() {
    const options = {
        series: [68, 22, 10],
        chart: {
            type: 'donut',
            height: 300
        },
        labels: ['Repeat Customers', 'New Customers', 'Inactive'],
        colors: ['#28a745', '#007bff', '#dc3545'],
        legend: {
            position: 'bottom'
        }
    };

    const chart = new ApexCharts(document.querySelector("#customer-segment-chart"), options);
    chart.render();
}

function initializePurchasePatternChart() {
    const options = {
        series: [{
            name: 'Frequency',
            data: [25, 35, 20, 15, 5]
        }],
        chart: {
            type: 'bar',
            height: 300,
            toolbar: { show: false }
        },
        colors: ['#17a2b8'],
        xaxis: {
            categories: ['1-2 times', '3-5 times', '6-10 times', '11-20 times', '20+ times']
        },
        title: {
            text: 'Purchase Frequency (%)',
            align: 'center'
        }
    };

    const chart = new ApexCharts(document.querySelector("#purchase-pattern-chart"), options);
    chart.render();
}

// Advanced Analytics Charts
function initializeForecastChart() {
    const options = {
        series: [{
            name: 'Actual Sales',
            data: [4590, 5200, 3800, 6100, 4900, 5500, 4800, 5900, 6200, 4700]
        }, {
            name: 'Forecasted Sales',
            data: [null, null, null, null, null, null, null, null, null, null, 5100, 5400, 5700, 6000, 6300, 5800, 6100, 6400, 6700, 6200]
        }],
        chart: {
            type: 'line',
            height: 400,
            toolbar: { show: false }
        },
        colors: ['#007bff', '#28a745'],
        stroke: {
            curve: 'smooth',
            width: 3,
            dashArray: [0, 5]
        },
        xaxis: {
            categories: ['Day 1', 'Day 2', 'Day 3', 'Day 4', 'Day 5', 'Day 6', 'Day 7', 'Day 8', 'Day 9', 'Day 10', 'Day 11', 'Day 12', 'Day 13', 'Day 14', 'Day 15', 'Day 16', 'Day 17', 'Day 18', 'Day 19', 'Day 20']
        },
        title: {
            text: 'Sales Forecast - Next 30 Days',
            align: 'center'
        }
    };

    const chart = new ApexCharts(document.querySelector("#forecast-chart"), options);
    chart.render();
}

// Product table population function
function populateProductTable(data) {
    allProductData = [...data]; // Store data for filtering
    const tbody = document.getElementById('product-table-body');
    if (!tbody) return;

    let filteredData = [...data];

    // Filter by status
    if (currentFilters.status !== 'all') {
        filteredData = filteredData.filter(product => {
            const stockLevel = product.stock_level || 0;
            const reorderLevel = product.reorder_level || 0;

            if (currentFilters.status === 'out-of-stock' && stockLevel <= 0) return true;
            if (currentFilters.status === 'low-stock' && stockLevel > 0 && stockLevel <= reorderLevel) return true;
            if (currentFilters.status === 'in-stock' && stockLevel > reorderLevel) return true;

            return false;
        });
    }

    // Filter by search
    if (currentFilters.search) {
        filteredData = filteredData.filter(product => product.name.toLowerCase().includes(currentFilters.search));
    }

    // Sort
    const sortBy = currentFilters.sortBy;
    filteredData.sort((a, b) => {
        switch(sortBy) {
            case 'name-asc': return a.name.localeCompare(b.name);
            case 'name-desc': return b.name.localeCompare(a.name);
            case 'quantity-desc': return (b.quantity_sold || 0) - (a.quantity_sold || 0);
            case 'quantity-asc': return (a.quantity_sold || 0) - (b.quantity_sold || 0);
            case 'revenue-desc': return (b.revenue || 0) - (a.revenue || 0);
            case 'revenue-asc': return (a.revenue || 0) - (b.revenue || 0);
            case 'margin-desc': return (b.margin_percent || 0) - (a.margin_percent || 0);
            case 'margin-asc': return (a.margin_percent || 0) - (b.margin_percent || 0);
            case 'stock-desc': return (b.stock_level || 0) - (a.stock_level || 0);
            case 'stock-asc': return (a.stock_level || 0) - (b.stock_level || 0);
            default: return 0;
        }
    });

    const getStatus = (product) => {
        if (product.stock_level <= 0) return { text: 'Out of Stock', class: 'bg-danger' };
        if (product.stock_level <= product.reorder_level) return { text: 'Low Stock', class: 'bg-warning' };
        return { text: 'In Stock', class: 'bg-success' };
    };

    tbody.innerHTML = filteredData.slice(0, 20).map(product => {
        const status = getStatus(product);
        return `<tr><td>${product.name}</td><td>${parseFloat(product.quantity_sold || 0).toFixed(1)}</td><td>${formatCurrency(product.revenue || 0)}</td><td>${product.margin_percent ? parseFloat(product.margin_percent).toFixed(1) + '%' : 'N/A'}</td><td>${parseFloat(product.stock_level).toFixed(1)}</td><td><span class="badge ${status.class}">${status.text}</span></td></tr>`;
    }).join('');

    // If no data matches filters
    if (filteredData.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted">No products match the current filters.</td></tr>';
    }
}

function initializeChartsForSection(sectionId) {
    switch(sectionId) {
        case 'overview':
            loadKpiCards();
            loadSalesTrend(30);
            break;
        case 'products':
              loadProductAnalytics();
            break;
        case 'customers':
            initializeCustomerSegmentChart();
            initializePurchasePatternChart();
            break;
        case 'profitability':
            loadProfitabilityPeriod(30);
            initializeCostBreakdownChart();
            break;
        case 'analytics':
            initializeForecastChart();
            break;
        case 'settings':
            // Settings section - load settings
            (async () => {
                await loadSettings();
            })();
            break;
        case 'reconciliation':
            // Reconciliation section - initialize
            initializeReconciliation();
            break;
    }
}

// Export all necessary functions and variables
export {
    loadKpiCards,
    loadSalesTrend,
    renderSalesTable,
    loadProductAnalytics,
    initializeCustomerSegmentChart,
    initializePurchasePatternChart,
    initializeForecastChart,
    populateProductTable,
    initializeChartsForSection,
    currentFilters,
    allProductData,
    salesTrendMode,
    setSalesTrendMode
};