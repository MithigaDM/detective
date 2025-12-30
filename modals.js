// Import dependencies
import { fetchData, getSetting } from './api.js';
import { formatCurrency, getDayBoundaries, formatLocalDateTime } from './utils.js';
import { performManualMatch, loadReconciliationData, handleExcelUpload, performBulkManualMatch } from './reconciliation.js';

// Global variables for drill-down functionality
let isInDrillDown = false;
let originalSystemTableHTML = '';
let currentDrillDownPaymentId = null;

// Add this new function to show stock movement details
async function showStockMovementDetails(productName) {
    const modalContent = document.getElementById('stockModalContent');
    const modalTitle = document.getElementById('stockModalTitle');
    
    modalContent.innerHTML = '<div class="text-center p-5"><div class="spinner-border text-primary" role="status"></div></div>';
    window.stockMovementModal.show();
    
    modalTitle.textContent = `Stock Movement for ${productName}`;
    
    // Fetch stock movement data
    const sql = `
        SELECT
            i.name as product_name,
            i.item_number,
            COALESCE(iq.quantity, 0) as current_stock,
            i.reorder_level,
            i.cost_price,
            i.unit_price,
            -- Get recent inventory transactions
            inv.trans_date,
            inv.trans_items,
            inv.trans_user,
            inv.trans_comment,
            inv.trans_inventory,
            inv.trans_location,
            p.first_name,
            p.last_name
        FROM ospos_items i
        LEFT JOIN ospos_item_quantities iq ON i.item_id = iq.item_id
        LEFT JOIN ospos_inventory inv ON i.item_id = inv.trans_items
        LEFT JOIN ospos_people p ON inv.trans_user = p.person_id
        WHERE i.name = '${productName.replace(/'/g, "''")}' AND i.deleted = 0
        ORDER BY inv.trans_date DESC
        LIMIT 50
    `;

    const stockData = await fetchData(sql);
    
    if (stockData.length === 0) {
        modalContent.innerHTML = '<p class="text-center text-muted p-5">No stock movement data found for this product.</p>';
        return;
    }
    
    // Get product info from first record
    const productInfo = stockData[0];
    
    // Create summary section
    const summaryHtml = `
        <div class="row mb-4">
            <div class="col-md-6">
                <div class="card bg-light">
                    <div class="card-body">
                        <h6 class="card-subtitle mb-2 text-muted">Product Information</h6>
                        <div class="d-flex justify-content-between mb-1">
                            <strong>Product Name:</strong>
                            <span>${productInfo.product_name}</span>
                        </div>
                        ${productInfo.item_number ? `
                        <div class="d-flex justify-content-between mb-1">
                            <strong>Item Number:</strong>
                            <span>${productInfo.item_number}</span>
                        </div>` : ''}
                        <div class="d-flex justify-content-between mb-1">
                            <strong>Current Stock:</strong>
                            <span class="fw-bold ${productInfo.current_stock <= 0 ? 'text-danger' : productInfo.current_stock <= productInfo.reorder_level ? 'text-warning' : 'text-success'}">
                                ${Math.round(productInfo.current_stock)} units
                            </span>
                        </div>
                        <div class="d-flex justify-content-between mb-1">
                            <strong>Reorder Level:</strong>
                            <span>${productInfo.reorder_level} units</span>
                        </div>
                        <div class="d-flex justify-content-between mb-1">
                            <strong>Cost Price:</strong>
                            <span>${formatCurrency(productInfo.cost_price)}</span>
                        </div>
                        <div class="d-flex justify-content-between mb-1">
                            <strong>Selling Price:</strong>
                            <span>${formatCurrency(productInfo.unit_price)}</span>
                        </div>
                    </div>
                </div>
            </div>
            <div class="col-md-6">
                <div class="card bg-light">
                    <div class="card-body">
                        <h6 class="card-subtitle mb-2 text-muted">Stock Status</h6>
                        <div class="d-flex justify-content-between align-items-center mb-3">
                            <div>
                                <div class="progress" style="height: 20px;">
                                    <div class="progress-bar ${productInfo.current_stock <= 0 ? 'bg-danger' : productInfo.current_stock <= productInfo.reorder_level ? 'bg-warning' : 'bg-success'}" 
                                         role="progressbar" 
                                         style="width: ${productInfo.reorder_level > 0 ? Math.min(100, (productInfo.current_stock / productInfo.reorder_level) * 100+0.5) : 0}%;" 
                                         aria-valuenow="${productInfo.current_stock}" 
                                         aria-valuemin="0" 
                                         aria-valuemax="${productInfo.reorder_level}">
                                        ${parseFloat(productInfo.current_stock).toFixed(1)} / ${parseFloat(productInfo.reorder_level).toFixed(1)}
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div class="text-center mt-2">
                            <span class="badge ${productInfo.current_stock <= 0 ? 'bg-danger' : productInfo.current_stock <= productInfo.reorder_level ? 'bg-warning' : 'bg-success'}">
                                ${productInfo.current_stock <= 0 ? 'OUT OF STOCK' : productInfo.current_stock <= productInfo.reorder_level ? 'LOW STOCK' : 'IN STOCK'}
                            </span>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
    
    // Group and process inventory transactions
    const transactions = stockData.filter(item => item.trans_date);
    
    if (transactions.length === 0) {
        modalContent.innerHTML = summaryHtml + '<div class="alert alert-info">No recent inventory transactions recorded for this product.</div>';
        return;
    }
    
    // Create transactions section
    let transactionsHtml = '<h5 class="mb-3">Recent Stock Movements</h5>';
    transactionsHtml += '<div class="list-group">';
    
    transactions.forEach(trans => {
        const changeType = trans.trans_inventory > 0 ? 'Stock Added' : 'Stock Removed';
        const changeClass = trans.trans_inventory > 0 ? 'list-group-item-success' : 'list-group-item-danger';
        const user = trans.first_name ? `${trans.first_name} ${trans.last_name}` : 'System';
        const date = new Date(trans.trans_date).toLocaleString();

        // With this new formatting:
        const dateObj = new Date(trans.trans_date);
        const day = String(dateObj.getDate()).padStart(2, '0');
        const month = dateObj.toLocaleString('default', { month: 'short' });
        const year = dateObj.getFullYear();
        const formattedDate = `${day}-${month}-${year}`;
        
        transactionsHtml += `
            <div class="list-group-item ${changeClass}">
                <div class="d-flex justify-content-between align-items-center">
                    <div>
                        <strong>${Math.abs(parseFloat(trans.trans_inventory)).toFixed(1)} units ${changeType}</strong>
                        <div class="text-muted small">${formattedDate}</div>
                        <div class="text-muted small">By: ${user}</div>
                    </div>
                    <div class="text-end">
                        <span class="badge ${trans.trans_inventory > 0 ? 'bg-success' : 'bg-danger'}">
                            ${trans.trans_inventory > 0 ? '+' : ''}${parseFloat(trans.trans_inventory).toFixed(1)}
                        </span>
                    </div>
                </div>
                ${trans.trans_comment ? `<div class="mt-2 text-muted"><small><i class="bx bx-comment me-1"></i> ${trans.trans_comment}</small></div>` : ''}
                ${trans.trans_location ? `<div class="mt-1 text-muted"><small><i class="bx bx-map me-1"></i> Location: ${trans.trans_location}</small></div>` : ''}
            </div>
        `;
    });
    
    transactionsHtml += '</div>';
    
    modalContent.innerHTML = summaryHtml + transactionsHtml;
}
// Add this new function to show expense details for a category
async function showExpenseDetails(category, startDate, endDate) {
    const modalContent = document.getElementById('expenseModalContent');
    const modalTitle = document.getElementById('expenseModalTitle');

    modalContent.innerHTML = '<div class="text-center p-5"><div class="spinner-border text-primary" role="status"></div></div>';
    window.expenseModal.show();

    modalTitle.textContent = `Expenses for ${category}`;

    const sql = `
        SELECT e.date, e.amount, e.description, ec.category_description
        FROM ospos_expenses e
        LEFT JOIN ospos_expense_categories ec ON e.expense_category_id = ec.expense_category_id
        WHERE e.deleted = 0
          AND COALESCE(ec.category_description, 'Uncategorized') = '${category.replace(/'/g, "''")}'
          ${startDate && endDate ? `AND DATE(e.date) BETWEEN '${startDate}' AND '${endDate}'` : ''}
        ORDER BY e.date DESC
    `;

    const expenseData = await fetchData(sql);

    if (expenseData.length === 0) {
        modalContent.innerHTML = '<p class="text-center text-muted p-5">No expenses found for this category.</p>';
        return;
    }

    const totalAmount = expenseData.reduce((sum, e) => sum + parseFloat(e.amount || 0), 0);

    const summaryHtml = `
        <div class="row mb-4 text-center">
            <div class="col-6">
                <h6 class="text-muted mb-1">Total Expenses</h6>
                <h5 class="text-danger">${formatCurrency(totalAmount)}</h5>
            </div>
            <div class="col-6">
                <h6 class="text-muted mb-1">Number of Expenses</h6>
                <h5 class="text-warning">${expenseData.length}</h5>
            </div>
        </div>
        <h5 class="mb-3">Expense Details</h5>
        <div class="list-group">
    `;

    const expenseRows = expenseData.map(expense => {
        const dateObj = new Date(expense.date);
        const day = String(dateObj.getDate()).padStart(2, '0');
        const month = dateObj.toLocaleString('default', { month: 'short' });
        const year = dateObj.getFullYear();
        const formattedDate = `${day}-${month}-${year}`;

        return `
            <div class="list-group-item">
                <div class="d-flex justify-content-between align-items-center">
                    <div>
                        <strong>${formatCurrency(expense.amount)}</strong>
                        <div class="text-muted small">${formattedDate}</div>
                    </div>
                    <div class="text-end">
                        <div class="text-muted small">${expense.description || 'No description'}</div>
                    </div>
                </div>
            </div>
        `;
    }).join('');

    modalContent.innerHTML = summaryHtml + expenseRows + '</div>';
}
// Add this new function to show total expense drill down
async function showTotalExpenseDrillDown(startDate, endDate) {
    const modalContent = document.getElementById('expenseModalContent');
    const modalTitle = document.getElementById('expenseModalTitle');

    modalContent.innerHTML = '<div class="text-center p-5"><div class="spinner-border text-primary" role="status"></div></div>';
    window.expenseModal.show();

    modalTitle.textContent = `Total Expenses Breakdown`;

    const sql = `
        SELECT e.date, e.amount, e.description, ec.category_description
        FROM ospos_expenses e
        LEFT JOIN ospos_expense_categories ec ON e.expense_category_id = ec.expense_category_id
        WHERE e.deleted = 0
          ${startDate && endDate ? `AND DATE(e.date) BETWEEN '${startDate}' AND '${endDate}'` : ''}
        ORDER BY e.date DESC
    `;

    const expenseData = await fetchData(sql);

    if (expenseData.length === 0) {
        modalContent.innerHTML = '<p class="text-center text-muted p-5">No expenses found.</p>';
        return;
    }

    const totalAmount = expenseData.reduce((sum, e) => sum + parseFloat(e.amount || 0), 0);

    const summaryHtml = `
        <div class="row mb-4 text-center">
            <div class="col-6">
                <h6 class="text-muted mb-1">Total Expenses</h6>
                <h5 class="text-danger">${formatCurrency(totalAmount)}</h5>
            </div>
            <div class="col-6">
                <h6 class="text-muted mb-1">Number of Expenses</h6>
                <h5 class="text-warning">${expenseData.length}</h5>
            </div>
        </div>
        <h5 class="mb-3">All Expense Details</h5>
        <div class="list-group">
    `;

    const expenseRows = expenseData.map(expense => {
        const dateObj = new Date(expense.date);
        const day = String(dateObj.getDate()).padStart(2, '0');
        const month = dateObj.toLocaleString('default', { month: 'short' });
        const year = dateObj.getFullYear();
        const formattedDate = `${day}-${month}-${year}`;

        return `
            <div class="list-group-item">
                <div class="d-flex justify-content-between align-items-center">
                    <div>
                        <strong>${formatCurrency(expense.amount)}</strong>
                        <div class="text-muted small">${formattedDate}</div>
                        <div class="text-muted small">${expense.category_description || 'Uncategorized'}</div>
                    </div>
                    <div class="text-end">
                        <div class="text-muted small">${expense.description || 'No description'}</div>
                    </div>
                </div>
            </div>
        `;
    }).join('');

    modalContent.innerHTML = summaryHtml + expenseRows + '</div>';
}
// Add this new function to show a filtered stock movement modal
async function showFilteredStockMovementModal(title, products) {
    const modalContent = document.getElementById('stockModalContent');
    const modalTitle = document.getElementById('stockModalTitle');
    
    modalContent.innerHTML = '<div class="text-center p-5"><div class="spinner-border text-primary" role="status"></div></div>';
    window.stockMovementModal.show();
    modalTitle.textContent = title;
    
    // Create summary section
    let summaryHtml = `
        <div class="row mb-4">
            <div class="col-12">
                <div class="card bg-light">
                    <div class="card-body">
                        <h5 class="card-title">${title}</h5>
                        <p class="card-text">Total items: ${products.length}</p>
                    </div>
                </div>
            </div>
        </div>
        <h5 class="mb-3">Products List</h5>
        <div class="list-group">
    `;
    
    // Add each product to the list
    products.forEach(product => {
        const status = product.current_stock <= 0 ? 'Out of Stock' : 'Low Stock';
        const statusClass = product.current_stock <= 0 ? 'bg-danger' : 'bg-warning';
        const safeProductName = product.product_name.replace(/'/g, "\\'");
        
        summaryHtml += `
            <div class="list-group-item" style="cursor: pointer;" onclick="showStockMovementDetails('${safeProductName}')">
                <div class="d-flex justify-content-between align-items-center">
                    <div>
                        <strong>${product.product_name}</strong>
                        ${product.item_number ? `<div class="text-muted small">Item #: ${product.item_number}</div>` : ''}
                        <div class="text-muted small">Current Stock: ${parseFloat(product.current_stock).toFixed(1)} units</div>
                        <div class="text-muted small">Reorder Level: ${product.reorder_level} units</div>
                    </div>
                    <div class="text-end">
                        <span class="badge ${statusClass}">${status}</span>
                    </div>
                </div>
            </div>
        `;
    });
    
    summaryHtml += '</div>';
    modalContent.innerHTML = summaryHtml;
}

async function showTransactionDetails(params) {
    const modalContent = document.getElementById('modalContent');
    const modalTitle = document.getElementById('modalTitle');
    modalContent.innerHTML = '<div class="text-center p-5"><div class="spinner-border text-primary" role="status"></div></div>';
    if (!window.transactionModal) {
        console.error('transactionModal not initialized');
        return;
    }
    console.log('transactionModal type:', typeof transactionModal);
    console.log('transactionModal value:', transactionModal);
    console.log('transactionModal constructor:', transactionModal?.constructor?.name);
    if (window.bootstrap && window.bootstrap.Modal) {
        console.log('Is Bootstrap Modal instance:', transactionModal instanceof window.bootstrap.Modal);
    } else {
        console.log('Bootstrap not available for instanceof check');
    }
    try {
        window.transactionModal.show();
    } catch (e) {
        console.error('Error showing transactionModal:', e);
    }
    let sql = '', title = '', dateFilter = '', useClientSideFiltering = false, clientFilterStart = '', clientFilterEnd = '';

    const dateObj = new Date(params.date);
    const day = String(dateObj.getDate()).padStart(2, '0');
    const month = dateObj.toLocaleString('default', { month: 'short' });
    const year = dateObj.getFullYear();
    const formattedDate = `${day}-${month}-${year}`;

    switch (params.type) {
        case 'today':
            // For today, we'll query a broader range and filter client-side for efficiency
            const todayDayStartTime = await getSetting('dashboard', 'day_start_time') || '00:00';
            const [todayHours, todayMinutes] = todayDayStartTime.split(':').map(Number);

            if (todayHours === 0 && todayMinutes === 0) {
                // Use original logic for 00:00
                dateFilter = `WHERE DATE(sp.payment_time) = CURDATE()`;
                useClientSideFiltering = false;
            } else {
                // Query yesterday and today, filter client-side
                const yesterday = new Date();
                yesterday.setDate(yesterday.getDate() - 1);
                dateFilter = `WHERE DATE(sp.payment_time) >= '${yesterday.toISOString().slice(0, 10)}'`;
                useClientSideFiltering = true;
                clientFilterStart = (await getDayBoundaries(0)).start;
                clientFilterEnd = (await getDayBoundaries(0)).end;
            }
            title = "Today's Transactions";
            break;
        case 'week':
            const weekDayStartTime = await getSetting('dashboard', 'day_start_time') || '00:00';
            const [weekHours, weekMinutes] = weekDayStartTime.split(':').map(Number);
            if (weekHours === 0 && weekMinutes === 0) {
                // Use original logic for 00:00
                dateFilter = `WHERE sp.payment_time >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)`;
                useClientSideFiltering = false;
            } else {
                // Query broader range, filter client-side
                const weekAgo = new Date();
                weekAgo.setDate(weekAgo.getDate() - 8); // Extra day for safety
                dateFilter = `WHERE DATE(sp.payment_time) >= '${weekAgo.toISOString().slice(0, 10)}'`;
                useClientSideFiltering = true;
                clientFilterStart = (await getDayBoundaries(-7)).start;
            }
            title = "This Week's Transactions";
            break;
        case 'month':
            const monthDayStartTime = await getSetting('dashboard', 'day_start_time') || '00:00';
            const [monthHours, monthMinutes] = monthDayStartTime.split(':').map(Number);
            if (monthHours === 0 && monthMinutes === 0) {
                // Use original logic for 00:00
                dateFilter = `WHERE sp.payment_time >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)`;
                useClientSideFiltering = false;
            } else {
                // Query broader range, filter client-side
                const monthAgo = new Date();
                monthAgo.setDate(monthAgo.getDate() - 32); // Extra days for safety
                dateFilter = `WHERE DATE(sp.payment_time) >= '${monthAgo.toISOString().slice(0, 10)}'`;
                useClientSideFiltering = true;
                clientFilterStart = (await getDayBoundaries(-30)).start;
            }
            title = "This Month's Transactions";
            break;
        case 'day':
            // For specific day, calculate boundaries for that date
            const specificDayStartTime = await getSetting('dashboard', 'day_start_time') || '00:00';
            const [dayHours, dayMinutes] = specificDayStartTime.split(':').map(Number);
            if (dayHours === 0 && dayMinutes === 0) {
                // Use original logic for 00:00
                dateFilter = `WHERE DATE(sp.payment_time) = '${params.date}'`;
            } else {
                const dayStart = new Date(params.date);
                dayStart.setHours(dayHours, dayMinutes, 0, 0);
                const dayEnd = new Date(dayStart);
                dayEnd.setDate(dayEnd.getDate() + 1);
                dateFilter = `WHERE sp.payment_time >= '${formatLocalDateTime(dayStart)}' AND sp.payment_time < '${formatLocalDateTime(dayEnd)}'`;
            }
            title = `Transactions for ${formattedDate}`;
            break;
    }
    modalTitle.textContent = title;
    sql = `SELECT sp.payment_time, sp.payment_amount, sp.payment_type, sp.sale_id, s.sale_time, si.quantity_purchased, si.item_unit_price, si.discount, i.name as item_name, i.item_number, p.first_name, p.last_name FROM ospos_sales_payments sp LEFT JOIN ospos_sales s ON sp.sale_id = s.sale_id LEFT JOIN ospos_sales_items si ON s.sale_id = si.sale_id LEFT JOIN ospos_items i ON si.item_id = i.item_id
    	LEFT JOIN ospos_people p ON s.customer_id = p.person_id ${dateFilter} ORDER BY sp.payment_time DESC, sp.sale_id, si.line`;
    const transactionData = await fetchData(sql);

    // Apply client-side filtering if needed
    let filteredTransactionData = transactionData;
    if (useClientSideFiltering) {
        const filterStart = new Date(clientFilterStart);
        filteredTransactionData = transactionData.filter(item => {
            const paymentTime = new Date(item.payment_time);
            return paymentTime >= filterStart;
        });
        // Client-side filtering applied
    }

    if (filteredTransactionData.length === 0) { modalContent.innerHTML = '<p class="text-center text-muted p-5">No transactions found.</p>'; return; }
    const groupedTransactions = {};
    filteredTransactionData.forEach(item => {
        if (!groupedTransactions[item.sale_id]) {
            groupedTransactions[item.sale_id] = { payment_time: item.payment_time, payment_amount: item.payment_amount, payment_type: item.payment_type, sale_id: item.sale_id, customer_name: item.first_name ? `${item.first_name} ${item.last_name}` : 'Walk-in Customer', items: [] };
        }
        if (item.item_name) {
            groupedTransactions[item.sale_id].items.push({ name: item.item_name, item_number: item.item_number, quantity: item.quantity_purchased, unit_price: item.item_unit_price, discount: item.discount || 0 });
        }
    });
    const transactions = Object.values(groupedTransactions);
    const totalAmount = transactions.reduce((sum, t) => sum + parseFloat(t.payment_amount || 0), 0);
    const avgAmount = transactions.length > 0 ? totalAmount / transactions.length : 0;
    const summaryHtml = `<div class="row mb-4 text-center"><div class="col-4"><h6 class="text-muted mb-1">Total Amount</h6><h5 class="text-primary">${formatCurrency(totalAmount)}</h5></div><div class="col-4"><h6 class="text-muted mb-1">Transactions</h6><h5 class="text-success">${transactions.length}</h5></div><div class="col-4"><h6 class="text-muted mb-1">Average</h6><h5 class="text-info">${formatCurrency(avgAmount)}</h5></div></div>`;
    const transactionRows = transactions.map(t => {
        const itemsHtml = t.items.map(item => {
            const itemTotal = parseFloat(item.unit_price) * parseFloat(item.quantity) * (1 - parseFloat(item.discount) / 100);
            return `<div class="product-item mb-2 p-2"><div class="d-flex justify-content-between align-items-center"><div><strong>${item.name}</strong> ${item.item_number ? `<small class="text-muted">(${item.item_number})</small>` : ''}</div><div class="text-end"><strong>${formatCurrency(itemTotal)}</strong></div></div><div class="d-flex justify-content-between text-muted small"><span>Qty: ${parseFloat(item.quantity).toFixed(1)} &times; ${formatCurrency(item.unit_price)}</span></div></div>`;
        }).join('');

        
        // Date Formatting
        const paymentDateObj = new Date(t.payment_time);
        const paymentDay = String(paymentDateObj.getDate()).padStart(2, '0');
        const paymentMonth = paymentDateObj.toLocaleString('default', { month: 'short' });
        const paymentYear = paymentDateObj.getFullYear();
        const paymentHours = paymentDateObj.getHours().toString().padStart(2, '0');
        const paymentMinutes = paymentDateObj.getMinutes().toString().padStart(2, '0');
        const paymentSeconds = paymentDateObj.getSeconds().toString().padStart(2, '0');
        const formattedPaymentDate = `${paymentDay}-${paymentMonth}-${paymentYear} ${paymentHours}:${paymentMinutes}:${paymentSeconds}`;

            return `<div class="transaction-group mb-3"><div class="d-flex justify-content-between align-items-center mb-2 p-2 rounded" style="background-color: #e9ecef;"><div><strong>Sale #${t.sale_id}</strong> - ${formattedPaymentDate}
 <small class="text-muted">Customer: ${t.customer_name}</small></div><div class="text-end"><div><strong>${formatCurrency(t.payment_amount)}</strong></div><small><span class="badge bg-primary">${t.payment_type || 'Cash'}</span></small></div></div><div class="products-list ps-2 pe-2">${itemsHtml || '<div class="text-muted">No product details</div>'}</div></div>`;
    }).join('');
    modalContent.innerHTML = summaryHtml + transactionRows;
}
// System transaction drill-down functionality
async function showSystemTransactionDrillDown(saleId, paymentId) {
    const systemTable = document.getElementById('system-transactions-table');

    // If paymentId is null, we're going back to the list
    if (paymentId === null) {
        if (isInDrillDown && originalSystemTableHTML) {
            systemTable.innerHTML = originalSystemTableHTML;
            isInDrillDown = false;
            originalSystemTableHTML = '';
            currentDrillDownPaymentId = null;
            // Clear any checked checkboxes in the restored table
            systemTable.querySelectorAll('.form-check-input').forEach(cb => cb.checked = false);
            // Re-enable drag and drop for the restored rows
            if (typeof enableDragAndDrop === 'function') {
                setTimeout(() => enableDragAndDrop(), 100);
            }
            // Re-attach event listeners for checkboxes
            if (typeof window.updateTransactionTables === 'function') {
                setTimeout(() => {
                    window.updateTransactionTables();
                    // Also update selected totals to ensure badges are correct
                    if (typeof window.updateSelectedTotals === 'function') {
                        window.updateSelectedTotals();
                    }
                }, 100);
            }
        }
        return;
    }

    if (!isInDrillDown) {
        originalSystemTableHTML = systemTable.innerHTML;
        isInDrillDown = true;
    }
    currentDrillDownPaymentId = paymentId;

    // Find the specific system payment first
    const systemPayment = window.reconciliationData.systemTransactions.find(tx => tx.id === paymentId);
    if (!systemPayment) {
        systemTable.innerHTML = '<tr><td colspan="4" class="text-center text-danger p-5">Error: Could not find the specified system payment.</td></tr>';
        return;
    }

    // Use sale_id from payment if not provided
    const targetSaleId = saleId || systemPayment.sale_id;

    systemTable.innerHTML = '<tr><td colspan="4" class="text-center p-5"><div class="spinner-border text-primary" role="status"></div></td></tr>';

    // 1. Fetch all data for the sale
    const sql = `
        SELECT
            sp.payment_time, sp.payment_amount, sp.payment_type, sp.sale_id, sp.payment_id as payment_id,
            s.sale_time,
            si.quantity_purchased, si.item_unit_price, si.discount,
            i.name as item_name, i.item_number,
            p.first_name, p.last_name
        FROM ospos_sales_payments sp
        LEFT JOIN ospos_sales s ON sp.sale_id = s.sale_id
        LEFT JOIN ospos_sales_items si ON s.sale_id = si.sale_id
        LEFT JOIN ospos_items i ON si.item_id = i.item_id
        LEFT JOIN ospos_people p ON s.customer_id = p.person_id
        WHERE sp.sale_id = '${targetSaleId}'
        ORDER BY sp.payment_time DESC, sp.sale_id, si.line`;
    const transactionData = await fetchData(sql);

    // 3. Find potential bank matches
    const potentialMatches = window.reconciliationData.bankTransactions.filter(bankTx => {
        if (bankTx.matched) return false; // Already matched
        
        const amountDifference = Math.abs(bankTx.credit - systemPayment.payment_amount);
        const amountThreshold = systemPayment.payment_amount * 0.15; // Within 15%
        
        const systemDate = new Date(systemPayment.payment_time);
        const bankDate = new Date(bankTx.date);
        const timeDifference = Math.abs(systemDate - bankDate);
        const threeDaysInMillis = 3 * 24 * 60 * 60 * 1000; // Within 3 days

        return amountDifference <= amountThreshold && timeDifference <= threeDaysInMillis;
    }).sort((a,b) => Math.abs(a.credit - systemPayment.payment_amount) - Math.abs(b.credit - systemPayment.payment_amount)); // Sort by closest amount


    // 4. Generate and render the detailed HTML
    const detailedHTML = generateDetailedHTMLForSystem(transactionData, systemPayment, potentialMatches);
    systemTable.innerHTML = `<tr><td colspan="4">${detailedHTML}</td></tr>`;

    // Add event listeners for item checkboxes
    document.querySelectorAll('.item-check').forEach(cb => {
        cb.addEventListener('change', updateSelectedItemsTotal);
    });
}

function generateDetailedHTMLForSystem(transactionData, systemPayment, potentialMatches) {
    // Group items by sale
    const saleData = {};
    transactionData.forEach(item => {
        if (!saleData[item.sale_id]) {
            saleData[item.sale_id] = {
                sale_time: item.sale_time,
                payment_time: item.payment_time,
                payment_amount: item.payment_amount,
                payment_type: item.payment_type,
                customer_name: item.first_name ? `${item.first_name} ${item.last_name}` : 'Walk-in Customer',
                items: []
            };
        }
        if (item.item_name) {
            saleData[item.sale_id].items.push({
                name: item.item_name,
                item_number: item.item_number,
                quantity: item.quantity_purchased,
                unit_price: item.item_unit_price,
                discount: item.discount || 0
            });
        }
    });

    const sale = Object.values(saleData)[0]; // Should only be one sale

    // Calculate total items and total amount
    const totalItems = sale.items.length;
    const totalAmount = sale.items.reduce((sum, item) => {
        return sum + (parseFloat(item.unit_price) * parseFloat(item.quantity) * (1 - parseFloat(item.discount) / 100));
    }, 0);

    let html = `
        <div class="drilldown-content p-3">
            <div class="d-flex justify-content-between align-items-center mb-3">
                <h6 class="mb-0">Sale #${systemPayment.sale_id} Details</h6>
                <button class="btn btn-sm btn-outline-secondary" onclick="showSystemTransactionDrillDown(null, null)">Back to List</button>
            </div>

            <!-- Summary Section -->
            <div class="row mb-4 text-center">
                <div class="col-3">
                    <h6 class="text-muted mb-1">Total Amount</h6>
                    <h5 class="text-primary">${formatCurrency(systemPayment.payment_amount)}</h5>
                </div>
                <div class="col-3">
                    <h6 class="text-muted mb-1">Items</h6>
                    <h5 class="text-success">${totalItems}</h5>
                </div>
                <div class="col-3">
                    <h6 class="text-muted mb-1">Selected Items Total</h6>
                    <h5 id="selected-items-total" class="text-info">KES 0.00</h5>
                </div>
                <div class="col-3">
                    <h6 class="text-muted mb-1">Status</h6>
                    <h5><span class="badge ${systemPayment.matched ? 'bg-success' : 'bg-warning'}">${systemPayment.matched ? 'Matched' : 'Unmatched'}</span></h5>
                </div>
            </div>

            <!-- Transaction Group -->
            <div class="transaction-group mb-3">
                <div class="d-flex justify-content-between align-items-center mb-2 p-2 rounded" style="background-color: #e9ecef;">
                    <div>
                        <strong>Sale #${systemPayment.sale_id}</strong> - ${new Date(systemPayment.payment_time).toLocaleString()}
                        <small class="text-muted">Customer: ${sale.customer_name}</small>
                    </div>
                    <div class="text-end">
                        <div><strong>${formatCurrency(systemPayment.payment_amount)}</strong></div>
                        <small><span class="badge bg-primary">${systemPayment.payment_type || 'Cash'}</span></small>
                    </div>
                </div>
                <div class="products-list ps-2 pe-2">
    `;

    sale.items.forEach(item => {
        const itemTotal = parseFloat(item.unit_price) * parseFloat(item.quantity) * (1 - parseFloat(item.discount) / 100);
        html += `
            <div class="product-item mb-2 p-2">
                <div class="d-flex align-items-center">
                    <input type="checkbox" class="form-check-input item-check me-2" value="${item.item_id || item.name}">
                    <div class="flex-grow-1">
                        <div class="d-flex justify-content-between align-items-center">
                            <div>
                                <strong>${item.name}</strong> ${item.item_number ? `<small class="text-muted">(${item.item_number})</small>` : ''}
                            </div>
                            <div class="text-end">
                                <strong>${formatCurrency(itemTotal)}</strong>
                            </div>
                        </div>
                        <div class="d-flex justify-content-between text-muted small">
                            <span>Qty: ${parseFloat(item.quantity).toFixed(1)} &times; ${formatCurrency(item.unit_price)}</span>
                            ${item.discount > 0 ? `<span>Discount: ${item.discount}%</span>` : ''}
                        </div>
                    </div>
                </div>
            </div>
        `;
    });

    if (sale.items.length === 0) {
        html += '<div class="text-muted">No product details available</div>';
    }

    html += `
                </div>
            </div>

            <!-- Potential Bank Matches -->
            <div class="mb-3">
                <div class="d-flex justify-content-between align-items-center mb-2">
                    <h6 class="mb-0">Potential Bank Matches</h6>
                    <button class="btn btn-sm btn-success" onclick="performBulkMatchFromDrillDown('${systemPayment.id}')">Match Selected</button>
                </div>
    `;

    if (potentialMatches.length === 0) {
        html += '<p class="text-muted">No potential matches found within 15% amount difference and 3 days.</p>';
    } else {
        html += '<div class="list-group">';

        potentialMatches.forEach((match, index) => {
            const difference = Math.abs(match.credit - systemPayment.payment_amount);
            const differencePercent = (difference / systemPayment.payment_amount * 100).toFixed(1);
            html += `
                <div class="list-group-item">
                    <div class="d-flex justify-content-between align-items-center">
                        <div class="d-flex align-items-center">
                            <input type="checkbox" class="form-check-input me-3 drill-down-match-checkbox" value="${match.id}" data-system-id="${systemPayment.id}">
                            <div>
                                <strong>${match.details}</strong>
                                <div class="text-muted small">${match.date}</div>
                            </div>
                        </div>
                        <div class="text-end">
                            <div class="mb-1">${formatCurrency(match.credit)}</div>
                            <small class="text-muted">Difference: ${formatCurrency(difference)} (${differencePercent}%)</small>
                            <div class="mt-1">
                                <button class="btn btn-sm btn-primary" onclick="performManualMatch('${systemPayment.id}', '${match.id}')">Match</button>
                            </div>
                        </div>
                    </div>
                </div>
            `;
        });

        html += '</div>';
    }

    html += `
            </div>
        </div>
    `;

    return html;
}

async function performBulkMatchFromDrillDown(systemId) {
    const selectedCheckboxes = document.querySelectorAll('.drill-down-match-checkbox:checked');

    if (selectedCheckboxes.length === 0) {
        alert('Please select at least one bank transaction to match.');
        return;
    }

    let successCount = 0;
    let errorMessages = [];

    for (const checkbox of selectedCheckboxes) {
        const bankId = checkbox.value;
        try {
            await performManualMatch(systemId, bankId);
            successCount++;
        } catch (error) {
            errorMessages.push(`Failed to match with ${bankId}: ${error.message}`);
        }
    }

    if (successCount > 0) {
        showMatchNotification(`${successCount} transaction(s) matched successfully!`);
    }

    if (errorMessages.length > 0) {
        alert('Some matches failed:\n' + errorMessages.join('\n'));
    }

    // Clear selections
    selectedCheckboxes.forEach(cb => cb.checked = false);
}

function updateSelectedItemsTotal() {
    let total = 0;
    document.querySelectorAll('.item-check:checked').forEach(cb => {
        const itemDiv = cb.closest('.product-item');
        const priceElement = itemDiv.querySelector('.text-end strong');
        if (priceElement) {
            const priceText = priceElement.textContent;
            // Extract numeric value from formatted currency string like "KES 4,010.00"
            const amount = parseFloat(priceText.replace(/KES\s*|\s|,/g, '')) || 0;
            total += amount;
        }
    });
    const selectedTotalEl = document.getElementById('selected-items-total');
    if (selectedTotalEl) {
        selectedTotalEl.textContent = formatCurrency(total);
    }
    // Also update the system transactions header selected total
    const sysTotalBadge = document.getElementById('system-total-badge');
    if (sysTotalBadge) {
        const parts = sysTotalBadge.textContent.split(' | ');
        sysTotalBadge.textContent = `${parts[0]} | Selected: ${formatCurrency(total)}`;
    }
}

function initializeModals() {
    const transactionModalEl = document.getElementById('transactionModal');
    if (transactionModalEl) {
        const transactionModal = new bootstrap.Modal(transactionModalEl);
        window.transactionModal = transactionModal;
    } else {
        console.error('transactionModal element not found');
    }

    const stockMovementModalEl = document.getElementById('stockMovementModal');
    if (stockMovementModalEl) {
        const stockMovementModal = new bootstrap.Modal(stockMovementModalEl);
        window.stockMovementModal = stockMovementModal;
    } else {
        console.error('stockMovementModal element not found');
    }

    const expenseModalEl = document.getElementById('expenseModal');
    if (expenseModalEl) {
        const expenseModal = new bootstrap.Modal(expenseModalEl);
        window.expenseModal = expenseModal;
    } else {
        console.error('expenseModal element not found');
    }

    // Attach functions to window for onclick handlers
    window.showStockMovementDetails = showStockMovementDetails;
    window.showExpenseDetails = showExpenseDetails;
    window.showTotalExpenseDrillDown = showTotalExpenseDrillDown;
    window.showTransactionDetails = showTransactionDetails;
    window.showSystemTransactionDrillDown = showSystemTransactionDrillDown;
    window.showFilteredStockMovementModal = showFilteredStockMovementModal;
    window.performManualMatch = performManualMatch;
    window.loadReconciliationData = loadReconciliationData;
    window.handleExcelUpload = handleExcelUpload;
    window.performBulkManualMatch = performBulkManualMatch;
    window.performBulkMatchFromDrillDown = performBulkMatchFromDrillDown;
    window.updateSelectedItemsTotal = updateSelectedItemsTotal;
}

export {
    showStockMovementDetails,
    showExpenseDetails,
    showTotalExpenseDrillDown,
    showTransactionDetails,
    showSystemTransactionDrillDown,
    showFilteredStockMovementModal,
    initializeModals
};