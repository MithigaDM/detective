// Import dependencies
import { fetchData, getSetting } from './api.js';
import { formatCurrency, getDayBoundaries, getBusinessDayForDate, formatLocalDateTime } from './utils.js';
import { showExpenseDetails, showTotalExpenseDrillDown } from './modals.js';

async function updatePNL(startDate, endDate) {
    try {
        const pnlDiv = document.getElementById('pnl-report');
        pnlDiv.innerHTML = '<div class="text-center p-3"><div class="spinner-border text-primary" role="status"></div></div>';

        // Get calendar date range for querying
        const calendarStart = new Date(startDate + ' 00:00:00');
        const calendarEnd = new Date(endDate + ' 23:59:59');

        // Query Revenue and COS
        const revenueSql = `
            SELECT
                COALESCE(SUM(payments.total_payment), 0) AS revenue,
                COALESCE(SUM(items.total_cost), 0) AS cos
            FROM ospos_sales s
            LEFT JOIN (
                SELECT
                    sale_id,
                    SUM(payment_amount) AS total_payment
                FROM ospos_sales_payments
                GROUP BY sale_id
            ) payments ON s.sale_id = payments.sale_id
            LEFT JOIN (
                SELECT
                    si.sale_id,
                    SUM(si.quantity_purchased * i.cost_price) AS total_cost
                FROM ospos_sales_items si
                INNER JOIN ospos_items i
                    ON si.item_id = i.item_id
                    AND i.deleted = 0
                GROUP BY si.sale_id
            ) items ON s.sale_id = items.sale_id
            WHERE
                s.sale_time >= '${startDate} 00:00:00'
                AND s.sale_time < '${endDate} 23:59:59'
        `;
        const revenueData = await fetchData(revenueSql);
        const revenue = parseFloat(revenueData[0]?.revenue || 0);
        const cos = parseFloat(revenueData[0]?.cos || 0);

        // Query Expenses with breakdown
        const expensesSql = `
        SELECT
            COALESCE(ec.category_description, 'Uncategorized') as category_name,
            SUM(e.amount) as total_amount
        FROM ospos_expenses e
        LEFT JOIN ospos_expense_categories ec ON e.expense_category_id = ec.expense_category_id
        WHERE e.deleted = 0
          AND DATE(e.date) BETWEEN '${startDate}' AND '${endDate}'
        GROUP BY ec.category_description
        ORDER BY total_amount DESC
        `;
        const expenseData = await fetchData(expensesSql);
        const expenses = expenseData.reduce((sum, item) => sum + parseFloat(item.total_amount || 0), 0);

        // Query Closing Stock (inventory at end of period)
        const closingStockSql = `
            SELECT SUM(inv.trans_inventory * i.cost_price) as closing_stock
            FROM ospos_inventory inv
            JOIN ospos_items i ON inv.trans_items = i.item_id
            WHERE inv.trans_date <= '${formatLocalDateTime(calendarEnd)}'
              AND i.deleted = 0
        `;
        const closingData = await fetchData(closingStockSql);
        const closingStock = parseFloat(closingData[0]?.closing_stock || 0);

        // Query Opening Stock (inventory at start of period)
        const openingStockSql = `
        SELECT SUM(inv.trans_inventory * i.cost_price) as opening_stock
        FROM ospos_inventory inv
        JOIN ospos_items i ON inv.trans_items = i.item_id
        WHERE inv.trans_date < '${formatLocalDateTime(calendarStart)}'
          AND i.deleted = 0
        `;
        const openingData = await fetchData(openingStockSql);
        const openingStock = parseFloat(openingData[0]?.opening_stock || 0);

        // Query Purchases (inventory added during period)
        const purchasesSql = `
        SELECT SUM(inv.trans_inventory * i.cost_price) as purchases
        FROM ospos_inventory inv
        JOIN ospos_items i ON inv.trans_items = i.item_id
        WHERE inv.trans_inventory > 0
          AND inv.trans_date >= '${formatLocalDateTime(calendarStart)}'
          AND inv.trans_date <= '${formatLocalDateTime(calendarEnd)}'
          AND i.deleted = 0
        `;
        const purchasesData = await fetchData(purchasesSql);
        const purchases = parseFloat(purchasesData[0]?.purchases || 0);

        // Calculate Gross Profit and Net Profit
        const grossProfit = revenue - cos;
        const netProfit = grossProfit - expenses;

        // Format date range for header
        const dateRange = `${new Date(startDate).toLocaleDateString()} - ${new Date(endDate).toLocaleDateString()}`;

        // Helper functions for formatting
        const formatBreakdownValue = (value) => Math.round(value).toLocaleString('en-US');
        const formatDeductionTotal = (value) => `<strong><span class="text-danger">(${Math.round(value).toLocaleString('en-US')})</span></strong>`;
        const formatTotal = (value) => {
            const rounded = Math.round(value);
            if (rounded < 0) {
                return `<strong><span class="text-danger">(${Math.round(Math.abs(value)).toLocaleString('en-US')})</span></strong>`;
            } else {
                return `<strong>${rounded.toLocaleString('en-US')}</strong>`;
            }
        };
    
        // Generate individual expense rows
        let expenseBreakdownRows = '';
        if (expenseData.length > 0) {
            expenseBreakdownRows = expenseData.map(item =>
                `<tr><td>${item.category_name}</td><td class="text-end">${formatBreakdownValue(item.total_amount)}</td><td></td></tr>`
            ).join('');
        }
    
        // Create the table with 3 columns
        const tableHtml = `
            <h6 class="mb-3">Profit and Loss Statement for ${dateRange}</h6>
            <div class="table-responsive">
                <table class="table table-bordered table-sm">
                    <thead class="table-light">
                        <tr>
                            <th style="width: 66.67%">Description</th>
                            <th style="width: 16.67%">Workings</th>
                            <th style="width: 16.67%" class="text-end">Totals</th>
                        </tr>
                    </thead>
                    <tbody>
                        <!-- Revenue -->
                        <tr>
                            <td>Revenue</td>
                            <td></td>
                            <td class="text-end">${formatTotal(revenue)}</td>
                        </tr>
    
                        <!-- Cost of Sales Header -->
                        <tr>
                            <td><strong>Cost of Sales</strong></td>
                            <td></td>
                            <td></td>
                        </tr>
    
                        <!-- Opening Stock -->
                        <tr>
                            <td style="padding-left: 25px;">Opening Stock</td>
                            <td class="text-end">${formatBreakdownValue(openingStock)}</td>
                            <td></td>
                        </tr>
    
                        <!-- Add: Purchases -->
                        <tr>
                            <td style="padding-left: 25px;">Add: Purchases</td>
                            <td class="text-end">${formatBreakdownValue(purchases)}</td>
                            <td></td>
                        </tr>
    
                        <!-- Less: Closing Stock -->
                        <tr>
                            <td style="padding-left: 25px;">Less: Closing Stock</td>
                            <td class="text-end">${formatBreakdownValue(closingStock)}</td>
                            <td></td>
                        </tr>
    
                        <!-- Cost of Sales Total -->
                        <tr>
                            <td>Cost of Sales</td>
                            <td></td>
                            <td class="text-end">${formatDeductionTotal(cos)}</td>
                        </tr>
    
                        <!-- Gross Profit -->
                        <tr>
                            <td><strong>Gross Profit</strong></td>
                            <td></td>
                            <td class="text-end">${formatTotal(grossProfit)}</td>
                        </tr>
    
                        <!-- Expenses Header -->
                        <tr>
                            <td><strong>Expenses</strong></td>
                            <td></td>
                            <td></td>
                        </tr>
    
                        <!-- Individual Expense Rows -->
                        ${expenseData.map(item =>
                            `<tr class="expense-category-row" data-category="${item.category_name.replace(/"/g, '"')}" data-start-date="${startDate}" data-end-date="${endDate}"><td style="padding-left: 25px;">${item.category_name}</td><td class="text-end">${formatBreakdownValue(item.total_amount)}</td><td></td></tr>`
                        ).join('')}
    
                        <!-- Total Expenses -->
                        <tr>
                            <td></td>
                            <td></td>
                            <td class="text-end"><span style="cursor: pointer;" onclick="showTotalExpenseDrillDown('${startDate}', '${endDate}')">${formatDeductionTotal(expenses)}</span></td>
                        </tr>
    
                        <!-- Net Profit -->
                        <tr>
                            <td><strong>Net Profit</strong></td>
                            <td></td>
                            <td class="text-end">${formatTotal(netProfit)}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        `;

        pnlDiv.innerHTML = tableHtml;

    } catch (error) {
        console.error('Error updating P&L:', error);
        document.getElementById('pnl-report').innerHTML = '<div class="alert alert-danger">Error loading Profit and Loss data</div>';
    }
}

async function loadProfitabilityPeriod(days) {
    // Set active button
    document.querySelectorAll('#profit-7days, #profit-30days, #profit-90days, #profit-365days').forEach(btn => btn.classList.remove('active'));
    document.getElementById(`profit-${days}days`).classList.add('active');

    // Check if day start time is 00:00 (midnight)
    const dayStartTime = await getSetting('dashboard', 'day_start_time') || '00:00';
    const [hours, minutes] = dayStartTime.split(':').map(Number);

    if (hours === 0 && minutes === 0) {
        // Use original logic for 00:00 to maintain exact compatibility
        const endDate = new Date().toISOString().split('T')[0];
        const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

        // Set inputs
        document.getElementById('profit-start-date').value = startDate;
        document.getElementById('profit-end-date').value = endDate;
        // Load data
        await loadProfitabilityData(startDate, endDate);
        await updatePNL(startDate, endDate);
    } else {
        // For business days, use calendar date range that covers the business day period
        // Add extra days to ensure we capture all relevant sales
        const calendarStart = new Date();
        calendarStart.setDate(calendarStart.getDate() - days - 2); // Extra days for safety
        const calendarEnd = new Date();

        const startDate = calendarStart.toISOString().split('T')[0];
        const endDate = calendarEnd.toISOString().split('T')[0];

        // Set inputs
        document.getElementById('profit-start-date').value = startDate;
        document.getElementById('profit-end-date').value = endDate;
        // Load data
        await loadProfitabilityData(startDate, endDate);
        await updatePNL(startDate, endDate);
    }
}

async function loadProfitabilityData(startDate, endDate) {
    // Check if day start time is 00:00 (midnight)
    const dayStartTime = await getSetting('dashboard', 'day_start_time') || '00:00';
    const [hours, minutes] = dayStartTime.split(':').map(Number);

    if (hours === 0 && minutes === 0) {
        // Use original logic for 00:00 to maintain exact compatibility
        const sql = `
            SELECT
                dates.date,
                COALESCE(payments.revenue, 0) AS revenue,
                COALESCE(items.cogs, 0) AS cogs
            FROM (
                SELECT DATE(sp.payment_time) AS date
                FROM ospos_sales_payments sp
                WHERE DATE(sp.payment_time) BETWEEN '${startDate}' AND '${endDate}'
                GROUP BY DATE(sp.payment_time)
            ) AS dates
            LEFT JOIN (
                SELECT
                    DATE(s.sale_time) AS date,
                    SUM(sp.payment_amount) AS revenue
                FROM ospos_sales_payments sp
                LEFT JOIN ospos_sales s ON sp.sale_id = s.sale_id
                WHERE DATE(s.sale_time) BETWEEN '${startDate}' AND '${endDate}'
                GROUP BY DATE(s.sale_time)
            ) AS payments ON dates.date = payments.date
            LEFT JOIN (
                SELECT
                    DATE(s.sale_time) AS date,
                    SUM(si.quantity_purchased * i.cost_price) AS cogs
                FROM ospos_sales s
                JOIN ospos_sales_items si ON s.sale_id = si.sale_id
                JOIN ospos_items i ON si.item_id = i.item_id
                WHERE DATE(s.sale_time) BETWEEN '${startDate}' AND '${endDate}'
                  AND i.deleted = 0
                GROUP BY DATE(s.sale_time)
            ) AS items ON dates.date = items.date
            ORDER BY dates.date
        `;
        const data = await fetchData(sql);

        // Calculate totals
        let totalRevenue = 0;
        let totalCogs = 0;
        data.forEach(d => {
            totalRevenue += parseFloat(d.revenue || 0);
            totalCogs += parseFloat(d.cogs || 0);
        });
        const totalProfit = totalRevenue - totalCogs;
        const margin = totalRevenue > 0 ? (totalProfit / totalRevenue * 100) : 0;
        // Update metrics
        document.getElementById('revenue').textContent = formatCurrency(totalRevenue);
        document.getElementById('cogs').textContent = formatCurrency(totalCogs);
        document.getElementById('gross-profit').textContent = formatCurrency(totalProfit);
        document.getElementById('profit-margin').textContent = margin.toFixed(1) + '%';
        // Update chart
        renderProfitabilityChart(data);
    } else {
        // Use optimized business day logic - separate queries for revenue and COGS
        // Get calendar date range for querying (broader than business day range)
        const calendarStart = new Date(startDate + ' 00:00:00');
        const calendarEnd = new Date(endDate + ' 23:59:59');

        // Query revenue data (one row per sale)
        const revenueSql = `
            SELECT s.sale_time, sp.payment_amount as revenue
            FROM ospos_sales s
            LEFT JOIN ospos_sales_payments sp ON s.sale_id = sp.sale_id
            WHERE s.sale_time >= '${formatLocalDateTime(calendarStart)}'
              AND s.sale_time <= '${formatLocalDateTime(calendarEnd)}'
            ORDER BY s.sale_time ASC
        `;

        // Query COGS data (one row per item)
        const cogsSql = `
            SELECT s.sale_time, (si.quantity_purchased * i.cost_price) as cogs_item
            FROM ospos_sales s
            JOIN ospos_sales_items si ON s.sale_id = si.sale_id
            JOIN ospos_items i ON si.item_id = i.item_id
            WHERE s.sale_time >= '${formatLocalDateTime(calendarStart)}'
              AND s.sale_time <= '${formatLocalDateTime(calendarEnd)}'
              AND i.deleted = 0
            ORDER BY s.sale_time ASC
        `;

        const [revenueData, cogsData] = await Promise.all([
            fetchData(revenueSql),
            fetchData(cogsSql)
        ]);

        // Group by business day
        const businessDayGroups = {};

        // Process revenue data (one per sale)
        for (const row of revenueData) {
            if (!row.sale_time || !row.revenue) continue;

            const saleDate = new Date(row.sale_time);
            const businessDay = getBusinessDayForDate(saleDate, hours, minutes);
            const dayKey = businessDay.toISOString().slice(0, 10);

            if (!businessDayGroups[dayKey]) {
                businessDayGroups[dayKey] = {
                    date: dayKey,
                    revenue: 0,
                    cogs: 0
                };
            }

            businessDayGroups[dayKey].revenue += parseFloat(row.revenue || 0);
        }

        // Process COGS data (one per item)
        for (const row of cogsData) {
            if (!row.sale_time || !row.cogs_item) continue;

            const saleDate = new Date(row.sale_time);
            const businessDay = getBusinessDayForDate(saleDate, hours, minutes);
            const dayKey = businessDay.toISOString().slice(0, 10);

            if (!businessDayGroups[dayKey]) {
                businessDayGroups[dayKey] = {
                    date: dayKey,
                    revenue: 0,
                    cogs: 0
                };
            }

            businessDayGroups[dayKey].cogs += parseFloat(row.cogs_item || 0);
        }

        // Convert to data format expected by chart
        const data = Object.values(businessDayGroups)
            .map(group => ({
                date: group.date,
                revenue: group.revenue,
                cogs: group.cogs
            }))
            .sort((a, b) => a.date.localeCompare(b.date));

        // Calculate totals
        let totalRevenue = 0;
        let totalCogs = 0;
        data.forEach(d => {
            totalRevenue += parseFloat(d.revenue || 0);
            totalCogs += parseFloat(d.cogs || 0);
        });
        const totalProfit = totalRevenue - totalCogs;
        const margin = totalRevenue > 0 ? (totalProfit / totalRevenue * 100) : 0;

        // Update metrics
        document.getElementById('revenue').textContent = formatCurrency(totalRevenue);
        document.getElementById('cogs').textContent = formatCurrency(totalCogs);
        document.getElementById('gross-profit').textContent = formatCurrency(totalProfit);
        document.getElementById('profit-margin').textContent = margin.toFixed(1) + '%';

        // Update chart
        renderProfitabilityChart(data);
    }
}

async function initializeCostBreakdownChart(startDate = null, endDate = null) {
    try {
        let sql = `
            SELECT
                COALESCE(ec.category_description, 'Uncategorized') as category_name,
                SUM(e.amount) as total_amount
            FROM ospos_expenses e
            LEFT JOIN ospos_expense_categories ec ON e.expense_category_id = ec.expense_category_id
            WHERE e.deleted = 0
              ${startDate && endDate ? `AND DATE(e.date) BETWEEN '${startDate}' AND '${endDate}'` : ''}
            GROUP BY ec.category_description
            ORDER BY total_amount DESC
            LIMIT 10
        `;

        const expenseData = await fetchData(sql);

        if (expenseData.length === 0) {
            const options = {
                series: [{ name: 'Amount', data: [0] }],
                chart: { type: 'bar', height: 350, toolbar: { show: false } },
                plotOptions: { bar: { horizontal: true, barHeight: '60%' } },
                colors: ['#6c757d'],
                xaxis: { labels: { show: false } },
                yaxis: { labels: { show: false } },
                title: {
                    text: 'No expense data available',
                    align: 'center',
                    style: { fontSize: '12px', color: '#6c757d' }
                }
            };
            const chart = new ApexCharts(document.querySelector("#cost-breakdown-chart"), options);
            chart.render();
            return;
        }

        const categories = expenseData.map(item => item.category_name);
        const amounts = expenseData.map(item => parseFloat(item.total_amount));

        // Calculate total expenses
        const totalExpenses = amounts.reduce((sum, amount) => sum + amount, 0);

        // Update the total expenses display
        const totalElement = document.getElementById('total-expenses-amount');
        if (totalElement) {
            totalElement.textContent = formatCurrency(totalExpenses);
        }

        const options = {
            series: [{ name: 'Amount (KES)', data: amounts }],
            chart: { type: 'bar', height: 350, toolbar: { show: false } },
            plotOptions: {
                bar: {
                    horizontal: true,
                    barHeight: '60%',
                    borderRadius: 4,
                    dataLabels: {
                        position: 'bottom',
                        style: { fontSize: '10px', colors: ['#fff'] }
                    }
                }
            },
            colors: ['#fd7e14'],
            xaxis: {
                categories: categories,
                labels: {
                    show: true,
                    style: { fontSize: '10px', color: '#495057' },
                    rotate: -45
                }
            },
            yaxis: {
                labels: { show: true }
            },
            dataLabels: {
                enabled: true,
                textAnchor: 'start',
                style: { fontSize: '10px', colors: ['#000000'] },
                formatter: (value) => parseFloat(value).toLocaleString(),
                offsetX: 20
            },
            tooltip: { y: { formatter: (value) => formatCurrency(value) } },
            title: {
                text: 'Expenses by Category',
                align: 'center',
                style: { fontSize: '12px', fontWeight: 'bold', color: '#495057' }
            }
        };

        if (window.expenseChart) window.expenseChart.destroy();
        const chart = new ApexCharts(document.querySelector("#cost-breakdown-chart"), options);
        window.expenseChart = chart;
        chart.render();

        // Add click handlers for drill-down
        setTimeout(() => {
            chart.updateOptions({
                chart: {
                    events: {
                        dataPointSelection: function(event, chartContext, config) {
                            const category = categories[config.dataPointIndex];
                            showExpenseDetails(category, startDate, endDate);
                        }
                    }
                }
            });
        }, 100);

    } catch (error) {
        console.error('Error loading expense data:', error);
        const options = {
            series: [{ name: 'Amount', data: [0] }],
            chart: { type: 'bar', height: 350, toolbar: { show: false } },
            plotOptions: { bar: { horizontal: true, barHeight: '60%' } },
            colors: ['#dc3545'],
            xaxis: { labels: { show: false } },
            yaxis: { labels: { show: false } },
            title: { text: 'Unable to load expense data', align: 'center', style: { fontSize: '12px', color: '#dc3545' } }
        };
        const chart = new ApexCharts(document.querySelector("#cost-breakdown-chart"), options);
        chart.render();
    }
}

export {
    updatePNL,
    loadProfitabilityPeriod,
    loadProfitabilityData,
    initializeCostBreakdownChart
};