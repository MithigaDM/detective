// Import dependencies
import { loadSettings, saveSettings, fetchData } from './api.js';
import { formatCurrency, formatLocalDateTime } from './utils.js';
import { toggleReconciliationView, loadReconciliationData, handleExcelUpload, updateTransactionTables, performManualMatch, performBulkManualMatch } from './reconciliation.js';
import { showTransactionDetails, showStockMovementDetails, showExpenseDetails, showTotalExpenseDrillDown, showSystemTransactionDrillDown } from './modals.js';
import { loadSalesTrend, loadProductAnalytics, initializeChartsForSection, currentFilters, allProductData, salesTrendMode, setSalesTrendMode } from './charts.js';
import { loadProfitabilityData, initializeCostBreakdownChart, updatePNL } from './profitability.js';

// Global variables
let salesChart, topProductsChart, topRevenueChart, highMarginChart, lowMarginChart, profitabilityChart, costBreakdownChart;
let originalSystemTableHTML = ''; // For drill-down state management
let isInDrillDown = false;
let currentDrillDownPaymentId = null;


function handleResize() {
    const isMobile = window.innerWidth <= 767;
    const filterControls = document.querySelector('.card-header .d-flex');

    if (filterControls) {
        if (isMobile) {
            filterControls.classList.add('flex-column');
            filterControls.classList.remove('justify-content-between');
            filterControls.style.gap = '0.5rem';
        } else {
            filterControls.classList.remove('flex-column');
            filterControls.classList.add('justify-content-between');
            filterControls.style.gap = '';
        }
    }
}

// Call on load
handleResize();

// Call on resize
window.addEventListener('resize', handleResize);


// Add event listeners for filters and sorting
document.getElementById('status-filter').addEventListener('change', function() {
    currentFilters.status = this.value;
    if (document.getElementById('products').classList.contains('active')) {
        populateProductTable(allProductData);
    }
});

document.getElementById('sort-by').addEventListener('change', function() {
    currentFilters.sortBy = this.value;
    if (document.getElementById('products').classList.contains('active')) {
        populateProductTable(allProductData);
    }
});

document.getElementById('product-search').addEventListener('input', function() {
    currentFilters.search = this.value.toLowerCase();
    if (document.getElementById('products').classList.contains('active')) {
        populateProductTable(allProductData);
    }
});

export function setupNavigation() {
    const sidebar = document.getElementById('sidebar');
    const sidebarOverlay = document.getElementById('sidebar-overlay');
    const navbar = document.querySelector('.navbar');
    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    
    document.querySelectorAll('.nav-link').forEach(link => {
        link.addEventListener('click', e => {
            e.preventDefault();
            document.querySelector('.nav-link.active').classList.remove('active');
            link.classList.add('active');
            document.querySelector('.dashboard-section.active').classList.remove('active');
            const sectionId = link.getAttribute('data-section');
            document.getElementById(sectionId).classList.add('active');
            initializeChartsForSection(sectionId);
            
            // Auto-close sidebar on mobile after selection
            if (window.innerWidth < 768) {
                sidebar.classList.remove('show');
                sidebar.classList.remove('navbar-hidden');
                sidebarOverlay.classList.remove('show');
                if (navbar) navbar.classList.remove('hide-on-mobile');
            }
        });
    });
    
    // Mobile scroll behavior for navbar
        let lastScrollTop = 0;
        let scrollTimeout;
        
        window.addEventListener('scroll', () => {
            if (window.innerWidth >= 768) return; // Only on mobile
            
            clearTimeout(scrollTimeout);
            scrollTimeout = setTimeout(() => {
                const currentScroll = window.pageYOffset || document.documentElement.scrollTop;
                const navbar = document.querySelector('.navbar');
                
                if (currentScroll > lastScrollTop && currentScroll > 50) {
                    // Scrolling down & past 50px
                    navbar.classList.add('hide-on-scroll');
                } else {
                    // Scrolling up or at top
                    navbar.classList.remove('hide-on-scroll');
                }
                
                lastScrollTop = currentScroll <= 0 ? 0 : currentScroll;
            }, 10);
        });
        

    // Handle both mobile menu button and sidebar toggle
    function toggleSidebar() {
        sidebar.classList.toggle('show');
        if (window.innerWidth < 768) {
            sidebarOverlay.classList.toggle('show');
            if (navbar) navbar.classList.toggle('hide-on-mobile');
            sidebar.classList.toggle('navbar-hidden');
        }
    }
    
    if (mobileMenuBtn) {
        mobileMenuBtn.addEventListener('click', toggleSidebar);
    }
    
    const sidebarToggle = document.getElementById('sidebar-toggle');
    if (sidebarToggle) {
        sidebarToggle.addEventListener('click', toggleSidebar);
    }
    
    // Close sidebar when clicking overlay
    sidebarOverlay.addEventListener('click', () => {
        sidebar.classList.remove('show');
        sidebar.classList.remove('navbar-hidden');
        sidebarOverlay.classList.remove('show');
        if (navbar) navbar.classList.remove('hide-on-mobile');
    });
    
    document.getElementById('refresh-btn').addEventListener('click', () => {
        const activeSectionId = document.querySelector('.dashboard-section.active').id;
        initializeChartsForSection(activeSectionId);
    });
    document.getElementById('today-sales-card').addEventListener('click', () => showTransactionDetails({type: 'today'}));
    document.getElementById('weekly-sales-card').addEventListener('click', () => showTransactionDetails({type: 'week'}));
    document.getElementById('monthly-sales-card').addEventListener('click', () => showTransactionDetails({type: 'month'}));
    document.getElementById('transactions-card').addEventListener('click', () => showTransactionDetails({type: 'month'}));
    document.getElementById('chart-7days').addEventListener('click', () => loadSalesTrend(7));
    document.getElementById('chart-30days').addEventListener('click', () => loadSalesTrend(30));
    document.getElementById('chart-90days').addEventListener('click', () => loadSalesTrend(90));
    document.getElementById('chart-365days').addEventListener('click', () => loadSalesTrend(365));
    document.getElementById('sales-trend-toggle').addEventListener('click', function() {
        const toggleBtn = this;
        const modes = ['rolling', 'average', 'absolute'];
        const currentIndex = modes.indexOf(salesTrendMode);
        const nextIndex = (currentIndex + 1) % modes.length;
        const newMode = modes[nextIndex];
        setSalesTrendMode(newMode);
        const modeLabels = {
            'rolling': 'Rolling Sum',
            'average': 'Rolling Avg',
            'absolute': 'Absolute Values'
        };
        toggleBtn.textContent = modeLabels[newMode];
        toggleBtn.setAttribute('data-mode', newMode);
        // Reload current period
        const activeBtn = document.querySelector('#chart-7days.active, #chart-30days.active, #chart-90days.active, #chart-365days.active');
        const days = activeBtn ? parseInt(activeBtn.id.split('-')[1]) : 30;
        loadSalesTrend(days);
    });

    document.getElementById('profit-apply-range').addEventListener('click', async () => {
        const startDate = document.getElementById('profit-start-date').value;
        const endDate = document.getElementById('profit-end-date').value;
        if (startDate && endDate) {
            await loadProfitabilityData(startDate, endDate);
            await initializeCostBreakdownChart(startDate, endDate);
            await updatePNL(startDate, endDate);
        }
    });

    document.getElementById('profit-7days').addEventListener('click', async () => {
        await loadProfitabilityPeriod(7);
        await initializeCostBreakdownChart(
            document.getElementById('profit-start-date').value,
            document.getElementById('profit-end-date').value
        );
    });
    document.getElementById('profit-30days').addEventListener('click', async () => {
        await loadProfitabilityPeriod(30);
        await initializeCostBreakdownChart(
            document.getElementById('profit-start-date').value,
            document.getElementById('profit-end-date').value
        );
    });
    document.getElementById('profit-90days').addEventListener('click', async () => {
        await loadProfitabilityPeriod(90);
        await initializeCostBreakdownChart(
            document.getElementById('profit-start-date').value,
            document.getElementById('profit-end-date').value
        );
    });
    document.getElementById('profit-365days').addEventListener('click', async () => {
        await loadProfitabilityPeriod(365);
        await initializeCostBreakdownChart(
            document.getElementById('profit-start-date').value,
            document.getElementById('profit-end-date').value
        );
    });


    // Settings save button
    document.getElementById('save-settings-btn').addEventListener('click', saveSettings);
    
    // Add click handlers for metric badges to show filtered stock movement
    document.getElementById('low-stock-items').addEventListener('click', async function() {
        // Fetch low stock products
        const sql = `
            SELECT 
                i.name as product_name,
                i.item_number,
                COALESCE(iq.quantity, 0) as current_stock,
                i.reorder_level,
                i.cost_price,
                i.unit_price
            FROM ospos_items i
            LEFT JOIN ospos_item_quantities iq ON i.item_id = iq.item_id
            WHERE iq.quantity <= i.reorder_level AND i.deleted = 0 AND iq.quantity > 0
            ORDER BY iq.quantity ASC
            LIMIT 50
        `;
        
        const lowStockProducts = await fetchData(sql);

        if (lowStockProducts.length === 0) {
            alert('No low stock items found.');
            return;
        }

        // Show the stock movement modal with filtered products
        showFilteredStockMovementModal('Low Stock Items', lowStockProducts);
    });

    document.getElementById('out-of-stock-items').addEventListener('click', async function() {
        // Fetch out of stock products
        const sql = `
            SELECT
                i.name as product_name,
                i.item_number,
                COALESCE(iq.quantity, 0) as current_stock,
                i.reorder_level,
                i.cost_price,
                i.unit_price
            FROM ospos_items i
            LEFT JOIN ospos_item_quantities iq ON i.item_id = iq.item_id
            WHERE iq.quantity <= 0 AND i.deleted = 0
            ORDER BY i.name ASC
            LIMIT 50
        `;

        const outOfStockProducts = await fetchData(sql);

        if (outOfStockProducts.length === 0) {
            alert('No out of stock items found.');
            return;
        }

        // Show the stock movement modal with filtered products
        showFilteredStockMovementModal('Out of Stock Items', outOfStockProducts);
    });

    // Add event listener for expense category drill-down
    document.addEventListener('click', function(e) {
        if (e.target.closest('.expense-category-row')) {
            const row = e.target.closest('.expense-category-row');
            const category = row.getAttribute('data-category');
            const startDate = row.getAttribute('data-start-date');
            const endDate = row.getAttribute('data-end-date');
            showExpenseDetails(category, startDate, endDate);
        }
    });

    // Reconciliation event listeners
    document.getElementById('sales-reconciliation-btn').addEventListener('click', () => toggleReconciliationView('sales'));
    document.getElementById('cashflow-statement-btn').addEventListener('click', () => toggleReconciliationView('cashflow'));
    document.getElementById('load-reconciliation-data').addEventListener('click', loadReconciliationData);
    document.getElementById('import-reconciliation-data').addEventListener('click', () => document.getElementById('excel-file-input').click());
    document.getElementById('excel-file-input').addEventListener('change', handleExcelUpload);

    // Reconciliation Filters
    ['sys-filter-date-start', 'sys-filter-date-end', 'sys-filter-status', 'sys-sort'].forEach(id => document.getElementById(id)?.addEventListener('change', updateTransactionTables));
    ['bank-filter-date-start', 'bank-filter-date-end', 'bank-filter-type', 'bank-filter-status', 'bank-sort'].forEach(id => document.getElementById(id)?.addEventListener('change', updateTransactionTables));

    // Manual Match Button
    document.getElementById('btn-manual-match').addEventListener('click', performBulkManualMatch);

    // Check-all listeners
    document.getElementById('sys-check-all')?.addEventListener('change', function(e) {
        document.querySelectorAll('#system-transactions-table .form-check-input').forEach(cb => cb.checked = e.target.checked);
    });
    document.getElementById('bank-check-all')?.addEventListener('change', function(e) {
        document.querySelectorAll('#bank-transactions-table .form-check-input').forEach(cb => cb.checked = e.target.checked);
    });
}

