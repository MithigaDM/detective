// Import dependencies
import { API_BASE, API_TOKEN, fetchData } from './api.js';
import { formatCurrency, formatLocalDateTime } from './utils.js';

// Auto-matching algorithm
function performAutoMatching(systemTransactions, bankTransactions) {
    const matched = [];
    const unmatchedSystem = [];
    const unmatchedBank = [...bankTransactions];

    systemTransactions.forEach(systemTx => {
        let bestMatch = null;
        let bestConfidence = 0;

        bankTransactions.forEach(bankTx => {
            if (bankTx.matched) return; // Skip already matched bank transactions

            const amountMatch = Math.abs(systemTx.payment_amount - Math.abs(bankTx.amount)) / systemTx.payment_amount <= 0.05; // ±5%
            if (!amountMatch) return;

            const systemTime = new Date(systemTx.payment_time);
            const bankTime = new Date(bankTx.date + 'T12:00:00'); // Assume midday if no time
            const timeDiff = Math.abs(systemTime - bankTime) / (1000 * 60); // minutes
            const timeMatch = timeDiff <= 30; // ±30 minutes

            if (timeMatch) {
                // Calculate confidence score (0-100)
                const amountDiff = Math.abs(systemTx.payment_amount - Math.abs(bankTx.amount)) / systemTx.payment_amount;
                const timeDiffScore = timeDiff / 30; // Normalize to 0-1
                const confidence = Math.round((1 - amountDiff) * (1 - timeDiffScore) * 100);

                if (confidence > bestConfidence) {
                    bestMatch = bankTx;
                    bestConfidence = confidence;
                }
            }
        });

        if (bestMatch && bestConfidence >= 70) { // Minimum confidence threshold
            systemTx.matched = true;
            systemTx.confidence_score = bestConfidence;
            systemTx.matched_bank_id = bestMatch.id;
            bestMatch.matched = true;
            bestMatch.matched_system_id = systemTx.id;
            matched.push({ system: systemTx, bank: bestMatch, confidence: bestConfidence });

            // Remove from unmatched bank list
            const index = unmatchedBank.findIndex(tx => tx.id === bestMatch.id);
            if (index > -1) unmatchedBank.splice(index, 1);
        } else {
            unmatchedSystem.push(systemTx);
        }
    });

    return { matched, unmatchedSystem, unmatchedBank };
}

// Manual matching functions
function enableDragAndDrop() {
    // Make system transactions draggable
    document.querySelectorAll('#system-transactions-table tr[data-id]').forEach(row => {
        row.draggable = true;
        row.addEventListener('dragstart', handleDragStart);
    });

    // Make bank transactions droppable
    document.querySelectorAll('#bank-transactions-table tr[data-id]').forEach(row => {
        row.addEventListener('dragover', handleDragOver);
        row.addEventListener('drop', handleDrop);
        row.addEventListener('dragleave', handleDragLeave);
    });
}

function handleDragStart(e) {
    e.dataTransfer.setData('text/plain', e.target.getAttribute('data-id'));
    e.target.classList.add('dragging');
}

function handleDragOver(e) {
    e.preventDefault();
    e.currentTarget.classList.add('drag-over');
}

function handleDragLeave(e) {
    e.currentTarget.classList.remove('drag-over');
}

function handleDrop(e) {
    e.preventDefault();
    e.currentTarget.classList.remove('drag-over');

    const systemId = e.dataTransfer.getData('text/plain');
    const bankId = e.currentTarget.getAttribute('data-id');

    if (systemId && bankId) {
        performManualMatch(systemId, bankId);
    }
}

async function performManualMatch(systemId, bankId) {
    // Find transactions
    const systemTx = window.reconciliationData.systemTransactions.find(tx => tx.id === systemId);
    const bankTx = window.reconciliationData.bankTransactions.find(tx => tx.id === bankId);

    if (systemTx && bankTx && !systemTx.matched && !bankTx.matched) {
        try {
            // POST to API
            const url = `${API_BASE}?endpoint=match-transactions&token=${API_TOKEN}`;
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    sales_payment_id: systemId,
                    bank_transaction_id: bankId
                })
            });

            if (!response.ok) {
                throw new Error(`API request failed: ${response.status} ${response.statusText}`);
            }

            const data = await response.json();
            if (!data.success) {
                throw new Error(data.error || 'Matching failed');
            }

            // Mark as manually matched
            systemTx.matched = true;
            systemTx.confidence_score = 100; // Manual match = 100% confidence
            systemTx.matched_bank_id = bankId;
            bankTx.matched = true;
            bankTx.matched_system_id = systemId;

            // Update UI
            updateTransactionTables();
            updateReconciliationMetrics();

            // Show success message
            showMatchNotification('Transactions matched successfully!');

        } catch (error) {
            console.error('Error matching transactions:', error);
            alert('Error matching transactions: ' + error.message);
        }
    }
}

async function performBulkManualMatch() {
    // Get selected system transactions
    const selectedSystemIds = Array.from(document.querySelectorAll('#system-transactions-table .form-check-input:checked')).map(cb => cb.value);
    // Get selected bank transactions
    const selectedBankIds = Array.from(document.querySelectorAll('#bank-transactions-table .form-check-input:checked')).map(cb => cb.value);

    if (selectedSystemIds.length === 0 || selectedBankIds.length === 0) {
        alert('Please select at least one system transaction and one bank transaction to match.');
        return;
    }

    if (selectedSystemIds.length !== selectedBankIds.length) {
        alert('Please select the same number of system and bank transactions to match.');
        return;
    }

    let successCount = 0;
    let errorMessages = [];

    // Try to match them in order
    for (let i = 0; i < selectedSystemIds.length; i++) {
        const systemId = selectedSystemIds[i];
        const bankId = selectedBankIds[i];

        try {
            await performManualMatch(systemId, bankId);
            successCount++;
        } catch (error) {
            errorMessages.push(`Failed to match ${systemId} with ${bankId}: ${error.message}`);
        }
    }

    if (successCount > 0) {
        showMatchNotification(`${successCount} transaction(s) matched successfully!`);
    }

    if (errorMessages.length > 0) {
        alert('Some matches failed:\n' + errorMessages.join('\n'));
    }

    // Clear selections
    document.querySelectorAll('#system-transactions-table .form-check-input:checked, #bank-transactions-table .form-check-input:checked').forEach(cb => cb.checked = false);
    document.getElementById('sys-check-all').checked = false;
    document.getElementById('bank-check-all').checked = false;
    updateSelectedTotals();
}

function showMatchNotification(message) {
    // Simple notification
    const notification = document.createElement('div');
    notification.className = 'alert alert-success alert-dismissible fade show position-fixed';
    notification.style.cssText = 'top: 20px; right: 20px; z-index: 9999; min-width: 300px;';
    notification.innerHTML = `
        <i class="bx bx-check me-1"></i>${message}
        <button type="button" class="btn-close" data-bs-dismiss="alert"></button>
    `;
    document.body.appendChild(notification);

    setTimeout(() => {
        notification.remove();
    }, 3000);
}

async function loadReconciliationData() {
    const startDate = document.getElementById('reconciliation-start-date').value;
    const endDate = document.getElementById('reconciliation-end-date').value;

    if (!startDate || !endDate) {
        alert('Please select both start and end dates.');
        return;
    }

    document.getElementById('reconciliation-status').textContent = 'Loading...';

    try {
        // Fetch reconciliation data from API
        const url = `${API_BASE}?endpoint=reconciliation&startDate=${startDate}&endDate=${endDate}&token=${API_TOKEN}`;
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`API request failed: ${response.status} ${response.statusText}`);
        }
        const data = await response.json();
        if (!data.success) {
            throw new Error(data.error || 'API returned error');
        }

        // Map system transactions
        const systemTransactions = data.sales_payments.map(payment => ({
            id: payment.payment_id,
            payment_time: payment.payment_time,
            payment_amount: parseFloat(payment.payment_amount),
            payment_type: payment.payment_type,
            sale_id: payment.sale_id,
            matched: false, // Will be set by matching logic
            confidence_score: 0,
            matched_bank_id: null
        }));

        // Map bank transactions
        const bankTransactions = data.bank_transactions.map(tx => ({
            id: tx.transaction_id,
            date: tx.transaction_date,
            details: tx.details,
            debit: parseFloat(tx.amount) < 0 ? Math.abs(parseFloat(tx.amount)) : 0,
            credit: parseFloat(tx.amount) > 0 ? parseFloat(tx.amount) : 0,
            balance: 0, // Not provided in API response
            type: parseFloat(tx.amount) > 0 ? 'Credit' : 'Debit',
            matched: false,
            matched_system_id: null
        }));

        // Store data globally
        window.reconciliationData.systemTransactions = systemTransactions;
        window.reconciliationData.bankTransactions = bankTransactions;

        // Perform auto-matching
        const matchingResult = performAutoMatching(systemTransactions, bankTransactions);
        window.reconciliationData.matched = matchingResult.matched;
        window.reconciliationData.unmatchedSystem = matchingResult.unmatchedSystem;
        window.reconciliationData.unmatchedBank = matchingResult.unmatchedBank;

        // Update UI
        updateTransactionTables();
        updateReconciliationMetrics();

        // Update cashflow view if active
        if (document.getElementById('cashflow-statement-view').classList.contains('active')) {
            populateCashflowStatement();
        }

        document.getElementById('reconciliation-status').textContent = 'Data Loaded & Auto-Matched';

        // Enable drag-and-drop for manual matching
        enableDragAndDrop();

    } catch (error) {
        console.error('Error loading reconciliation data:', error);
        document.getElementById('reconciliation-status').textContent = 'Error Loading Data';
        alert('Error loading reconciliation data. Please try again.');
    }
}

async function handleExcelUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    const statusEl = document.getElementById('reconciliation-status');
    statusEl.textContent = 'Processing bank statement...';

    try {
        const data = await file.arrayBuffer();
        const workbook = XLSX.read(data, { type: 'array' });
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        // Extract raw 2D array of rows
        const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: "" });

        if (rows.length < 5) {
            throw new Error('The uploaded file is too short to be a valid statement.');
        }

        // --- 1. FIND THE START OF TRANSACTIONS ---
        // We look for the row containing "TRANSACTION TYPE" to skip the metadata headers
        let headerRowIndex = -1;
        for (let i = 0; i < rows.length; i++) {
            const rowValues = rows[i].map(v => (v || "").toString().toLowerCase());
            if (rowValues.includes('transaction type') || rowValues.includes('running balance')) {
                headerRowIndex = i;
                break;
            }
        }

        if (headerRowIndex === -1) {
            throw new Error('Could not identify the transaction table. Please ensure "TRANSACTION TYPE" is present.');
        }

        // --- 2. SCRAPE SUMMARY DATA FROM TOP ROWS ---
        let accountNumber = "";
        let totalCredits = 0;
        let totalDebits = 0;
        let periodStart = null;
        let periodEnd = null;

        rows.slice(0, headerRowIndex).forEach(row => {
            const rowString = row.join(' ');
            if (rowString.includes('Account number')) accountNumber = row[1] || row[2];
            if (rowString.includes('Payment IN')) totalCredits = parseFloat(row[4].toString().replace(/,/g, '') || 0);
            if (rowString.includes('Payment OUT')) totalDebits = parseFloat(row[4].toString().replace(/,/g, '') || 0);
            
            // Extract date range (e.g. 01/11/2024-01/11/2025)
            const dateMatch = rowString.match(/(\d{2}\/\d{2}\/\d{4})-(\d{2}\/\d{2}\/\d{4})/);
            if (dateMatch) {
                periodStart = dateMatch[1].split('/').reverse().join('-'); // Convert to YYYY-MM-DD
                periodEnd = dateMatch[2].split('/').reverse().join('-');
            }
        });

        // --- 3. MAP TRANSACTIONS ---
        const transactions = [];
        const dataRows = rows.slice(headerRowIndex + 1);

        dataRows.forEach((row, index) => {
            // Skip rows without a date (usually empty rows at the end)
            if (!row[2] || row[2].toString().trim() === "") return;

            const credit = parseFloat(row[5].toString().replace(/,/g, '') || 0);
            const debit = parseFloat(row[4].toString().replace(/,/g, '') || 0);
            
            // Calculate Net Amount for the 'amount' column
            const netAmount = credit - debit;

            transactions.push({
                // Convert "01 Nov 2025" to "2025-11-01"
                date: new Date(row[2]).toISOString().split('T')[0],
                description: row[1] || "No Description",
                amount: netAmount,
                balance: parseFloat(row[6].toString().replace(/,/g, '') || 0)
            });
        });

        // --- 4. PREPARE & SEND PAYLOAD ---
        const payload = {
            filename: file.name,
            account_number: accountNumber,
            period_start: periodStart,
            period_end: periodEnd,
            total_credits: totalCredits,
            total_debits: totalDebits,
            transactions: transactions
        };

        const response = await fetch(`https://detective.co.ke/daewood/api/query.php?endpoint=import-bank-statement&token=ihTCOL123%!2`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const result = await response.json();

        if (result.success) {
            statusEl.className = 'text-success';
            statusEl.textContent = result.message;

            // Refresh local UI state
            window.reconciliationData.bankTransactions = transactions.map((tx, index) => ({
                id: `excel_${Date.now()}_${index}`,
                date: tx.date,
                details: tx.description,
                debit: tx.amount < 0 ? Math.abs(tx.amount) : 0,
                credit: tx.amount > 0 ? tx.amount : 0,
                balance: tx.balance,
                type: tx.amount > 0 ? 'Credit' : 'Debit',
                matched: false,
                matched_system_id: null
            }));
            if (typeof updateTransactionTables === "function") updateTransactionTables();
        } else {
            throw new Error(result.error || 'Server error during import.');
        }

    } catch (error) {
        console.error('Excel Import Error:', error);
        statusEl.className = 'text-danger';
        statusEl.textContent = 'Error: ' + error.message;
    }
}

function updateTransactionTables() {
    const { systemTransactions, bankTransactions } = window.reconciliationData;
    
    // --- System Transactions Logic ---
    const sysStart = document.getElementById('sys-filter-date-start')?.value;
    const sysEnd = document.getElementById('sys-filter-date-end')?.value;
    const sysStatus = document.getElementById('sys-filter-status')?.value || 'all';
    const sysSort = document.getElementById('sys-sort')?.value || 'date-desc';

    let filteredSystem = systemTransactions.filter(tx => {
        const txDate = tx.payment_time.split(' ')[0];
        if (sysStart && txDate < sysStart) return false;
        if (sysEnd && txDate > sysEnd) return false;
        if (sysStatus === 'matched' && !tx.matched) return false;
        if (sysStatus === 'unmatched' && tx.matched) return false;
        return true;
    });

    // Sort System
    filteredSystem.sort((a, b) => {
        if (sysSort === 'date-desc') return new Date(b.payment_time) - new Date(a.payment_time);
        if (sysSort === 'date-asc') return new Date(a.payment_time) - new Date(b.payment_time);
        if (sysSort === 'amount-desc') return b.payment_amount - a.payment_amount;
        if (sysSort === 'amount-asc') return a.payment_amount - b.payment_amount;
        return 0;
    });

    // Update System Total
    const sysTotal = filteredSystem.reduce((sum, tx) => sum + tx.payment_amount, 0);
    const sysTotalBadge = document.getElementById('system-total-badge');
    if (sysTotalBadge) sysTotalBadge.textContent = `Total: ${formatCurrency(sysTotal)} | Selected: KES 0.00`;

    // Update system transactions table
    const systemTable = document.getElementById('system-transactions-table');
    if (filteredSystem.length === 0) {
        systemTable.innerHTML = '<tr><td colspan="4" class="text-center text-muted">No system transactions found</td></tr>';
    } else {
        const systemRows = filteredSystem.map(tx => {
            const date = new Date(tx.payment_time);
            const formattedDate = date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
            const status = tx.matched ? 'Matched' : 'Unmatched';
            const statusClass = tx.matched ? 'success' : 'warning';
            const confidence = tx.matched ? ` (${tx.confidence_score}%)` : '';

            return `<tr data-id="${tx.id}" class="${tx.matched ? 'bg-light-green' : 'table-warning'}" onclick="showSystemTransactionDrillDown('${tx.sale_id}', ${tx.id})" style="cursor: pointer;">
                <td onclick="event.stopPropagation()"><input type="checkbox" class="form-check-input" value="${tx.id}"></td>
                <td>${formattedDate}</td>
                <td>Sale #${tx.sale_id} (${tx.payment_type})</td>
                <td>${formatCurrency(tx.payment_amount)}</td>
                <td class="text-${statusClass}"><span class="badge bg-${statusClass}">${status}${confidence}</span></td>
            </tr>`;
        }).join('');
        systemTable.innerHTML = systemRows;
    }

    // --- Bank Transactions Logic ---
    const bankStart = document.getElementById('bank-filter-date-start')?.value;
    const bankEnd = document.getElementById('bank-filter-date-end')?.value;
    const bankType = document.getElementById('bank-filter-type')?.value || 'all';
    const bankStatus = document.getElementById('bank-filter-status')?.value || 'all';
    const bankSort = document.getElementById('bank-sort')?.value || 'date-desc';

    let filteredBank = bankTransactions.filter(tx => {
        if (bankStart && tx.date < bankStart) return false;
        if (bankEnd && tx.date > bankEnd) return false;
        if (bankType !== 'all' && tx.type !== bankType) return false;
        if (bankStatus === 'matched' && !tx.matched) return false;
        if (bankStatus === 'unmatched' && tx.matched) return false;
        return true;
    });

    // Sort Bank
    filteredBank.sort((a, b) => {
        const amountA = a.debit > 0 ? -a.debit : a.credit;
        const amountB = b.debit > 0 ? -b.debit : b.credit;
        if (bankSort === 'date-desc') return new Date(b.date) - new Date(a.date);
        if (bankSort === 'date-asc') return new Date(a.date) - new Date(b.date);
        if (bankSort === 'amount-desc') return amountB - amountA;
        if (bankSort === 'amount-asc') return amountA - amountB;
        return 0;
    });

    // Update Bank Total
    const bankTotal = filteredBank.reduce((sum, tx) => sum + (tx.debit > 0 ? -tx.debit : tx.credit), 0);
    const bankTotalBadge = document.getElementById('bank-total-badge');
    if (bankTotalBadge) bankTotalBadge.textContent = `Total: ${formatCurrency(bankTotal)} | Selected: KES 0.00`;

    // Update bank transactions table
    const bankTable = document.getElementById('bank-transactions-table');
    if (filteredBank.length === 0) {
        bankTable.innerHTML = '<tr><td colspan="5" class="text-center text-muted">No bank transactions found</td></tr>';
    } else {
        const bankRows = filteredBank.map(tx => {
            const amount = tx.debit > 0 ? -tx.debit : tx.credit;
            const status = tx.matched ? 'Matched' : 'Unmatched';
            const statusClass = tx.matched ? 'success' : 'warning';

            return `<tr data-id="${tx.id}" class="${tx.matched ? 'bg-light-green' : 'table-warning'}">
                <td><input type="checkbox" class="form-check-input" value="${tx.id}"></td>
                <td>${tx.date}</td>
                <td>${tx.details} (${tx.type})</td>
                <td>${tx.type}</td>
                <td>${formatCurrency(amount)}</td>
                <td class="text-${statusClass}"><span class="badge bg-${statusClass}">${status}</span></td>
            </tr>`;
        }).join('');
        bankTable.innerHTML = bankRows;
    }
    
    // Re-enable drag and drop for the newly rendered rows
    enableDragAndDrop();

    // Add event listeners for checkboxes to update selected totals
    document.querySelectorAll('#system-transactions-table .form-check-input').forEach(cb => {
        cb.addEventListener('change', updateSelectedTotals);
    });
    document.querySelectorAll('#bank-transactions-table .form-check-input').forEach(cb => {
        cb.addEventListener('change', updateSelectedTotals);
    });

    // Check-all listeners
    const sysCheckAll = document.getElementById('sys-check-all');
    if (sysCheckAll) {
        sysCheckAll.addEventListener('change', function() {
            const isChecked = this.checked;
            document.querySelectorAll('#system-transactions-table .form-check-input').forEach(cb => {
                cb.checked = isChecked;
            });
            updateSelectedTotals();
        });
    }

    const bankCheckAll = document.getElementById('bank-check-all');
    if (bankCheckAll) {
        bankCheckAll.addEventListener('change', function() {
            const isChecked = this.checked;
            document.querySelectorAll('#bank-transactions-table .form-check-input').forEach(cb => {
                cb.checked = isChecked;
            });
            updateSelectedTotals();
        });
    }

    // Ensure selected totals are correct after updating tables
    updateSelectedTotals();
}

function updateReconciliationMetrics() {
    const systemTransactions = window.reconciliationData.systemTransactions;
    const bankTransactions = window.reconciliationData.bankTransactions;

    // Count matched transactions based on status
    const matchedCount = systemTransactions.filter(tx => tx.matched).length;

    const unmatchedSystemCount = systemTransactions.filter(tx => !tx.matched).length;
    const unmatchedBankCount = bankTransactions.filter(tx => !tx.matched).length;
    const unmatchedCount = unmatchedSystemCount + unmatchedBankCount;

    // Calculate total amounts
    const unmatchedSystemAmount = systemTransactions.filter(tx => !tx.matched).reduce((sum, tx) => sum + tx.payment_amount, 0);
    const unmatchedBankAmount = bankTransactions.filter(tx => !tx.matched).reduce((sum, tx) => sum + (tx.debit > 0 ? -tx.debit : tx.credit), 0);

    const totalVariance = Math.abs(unmatchedSystemAmount - unmatchedBankAmount);

    // Update metrics
    document.getElementById('matched-transactions').textContent = matchedCount.toString();
    document.getElementById('unmatched-transactions').textContent = unmatchedCount.toString();
    document.getElementById('total-variance').textContent = formatCurrency(totalVariance);
}

function initializeReconciliation() {
    // Set default dates to current month
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);

    document.getElementById('reconciliation-start-date').value = startOfMonth.toISOString().split('T')[0];
    document.getElementById('reconciliation-end-date').value = endOfMonth.toISOString().split('T')[0];

    // Reset metrics
    document.getElementById('matched-transactions').textContent = '0';
    document.getElementById('unmatched-transactions').textContent = '0';
    document.getElementById('total-variance').textContent = 'KES 0.00';
    document.getElementById('reconciliation-status').textContent = 'Not Started';

    // Initialize global data store
    window.reconciliationData = {
        systemTransactions: [],
        bankTransactions: [],
        matched: [],
        unmatchedSystem: [],
        unmatchedBank: []
    };
}

function toggleReconciliationView(view) {
    // Update button states
    document.getElementById('sales-reconciliation-btn').classList.toggle('active', view === 'sales');
    document.getElementById('cashflow-statement-btn').classList.toggle('active', view === 'cashflow');

    // Show/hide views
    document.getElementById('sales-reconciliation-view').classList.toggle('active', view === 'sales');
    document.getElementById('cashflow-statement-view').classList.toggle('active', view === 'cashflow');

    // Populate cashflow view if selected
    if (view === 'cashflow') {
        populateCashflowStatement();
    }
}

function categorizeTransaction(transaction) {
    const details = (transaction.details || '').toLowerCase();
    const type = (transaction.type || '').toLowerCase();

    // Inflows (Credits)
    if (transaction.credit > 0) {
        if (details.includes('settlement') || details.includes('sales') || details.includes('payment received')) {
            return 'Sales Settlements';
        } else if (details.includes('deposit') || details.includes('transfer in')) {
            return 'Deposits/Transfers In';
        } else if (details.includes('refund') || details.includes('reversal')) {
            return 'Refunds/Reversals';
        } else {
            return 'Other Inflows';
        }
    }
    // Outflows (Debits)
    else if (transaction.debit > 0) {
        if (details.includes('payment') || details.includes('withdrawal') || details.includes('cash')) {
            return 'Payments/Withdrawals';
        } else if (details.includes('transfer') || details.includes('bank transfer')) {
            return 'Transfers Out';
        } else if (details.includes('fee') || details.includes('charge') || details.includes('commission')) {
            return 'Fees/Charges';
        } else if (details.includes('purchase') || details.includes('buy')) {
            return 'Purchases';
        } else {
            return 'Other Outflows';
        }
    }
    return 'Uncategorized';
}

function populateCashflowStatement() {
    const bankTransactions = window.reconciliationData?.bankTransactions || [];

    if (bankTransactions.length === 0) {
        document.getElementById('cashflow-statement-table').innerHTML = '<tr><td colspan="5" class="text-center text-muted">No bank data loaded</td></tr>';
        // Reset summary
        document.getElementById('opening-balance').textContent = 'KES 0.00';
        document.getElementById('total-inflows').textContent = 'KES 0.00';
        document.getElementById('total-outflows').textContent = 'KES 0.00';
        document.getElementById('closing-balance').textContent = 'KES 0.00';
        document.getElementById('net-cashflow').textContent = 'KES 0.00';
        return;
    }

    // Sort transactions by date
    const sortedTransactions = [...bankTransactions].sort((a, b) => new Date(a.date) - new Date(b.date));

    // Calculate opening balance (first transaction's balance minus the first transaction amount)
    let openingBalance = 0;
    if (sortedTransactions.length > 0) {
        const firstTx = sortedTransactions[0];
        const firstAmount = firstTx.debit > 0 ? -firstTx.debit : firstTx.credit;
        openingBalance = firstTx.balance - firstAmount;
    }

    // Process transactions
    let runningTotal = openingBalance;
    let totalInflows = 0;
    let totalOutflows = 0;
    const categorizedTransactions = [];

    sortedTransactions.forEach(tx => {
        const amount = tx.debit > 0 ? -tx.debit : tx.credit;
        const category = categorizeTransaction(tx);
        const isInflow = amount > 0;

        if (isInflow) {
            totalInflows += amount;
        } else {
            totalOutflows += Math.abs(amount);
        }

        runningTotal += amount;

        categorizedTransactions.push({
            date: tx.date,
            category: category,
            description: tx.details,
            amount: amount,
            runningTotal: runningTotal,
            isInflow: isInflow
        });
    });

    const closingBalance = runningTotal;
    const netCashflow = totalInflows - totalOutflows;

    // Update summary
    document.getElementById('opening-balance').textContent = formatCurrency(openingBalance);
    document.getElementById('total-inflows').textContent = formatCurrency(totalInflows);
    document.getElementById('total-outflows').textContent = formatCurrency(totalOutflows);
    document.getElementById('closing-balance').textContent = formatCurrency(closingBalance);
    document.getElementById('net-cashflow').textContent = formatCurrency(netCashflow);

    // Set net cashflow color
    const netElement = document.getElementById('net-cashflow');
    netElement.className = 'metric-value';
    if (netCashflow > 0) {
        netElement.classList.add('text-success');
    } else if (netCashflow < 0) {
        netElement.classList.add('text-danger');
    }

    // Populate table
    const tableBody = document.getElementById('cashflow-statement-table');
    const rows = categorizedTransactions.map(tx => {
        const dateObj = new Date(tx.date);
        const day = String(dateObj.getDate()).padStart(2, '0');
        const month = dateObj.toLocaleString('default', { month: 'short' });
        const year = dateObj.getFullYear();
        const formattedDate = `${day}-${month}-${year}`;

        const amountClass = tx.isInflow ? 'text-success' : 'text-danger';
        const amountDisplay = tx.isInflow ? `+${formatCurrency(tx.amount)}` : formatCurrency(tx.amount);

        return `<tr>
            <td>${formattedDate}</td>
            <td>${tx.category}</td>
            <td>${tx.description}</td>
            <td class="text-end ${amountClass}">${amountDisplay}</td>
            <td class="text-end">${formatCurrency(tx.runningTotal)}</td>
        </tr>`;
    }).join('');

    tableBody.innerHTML = rows;
}

function updateSelectedTotals() {
    let sysTotal = 0;
    document.querySelectorAll('#system-transactions-table .form-check-input:checked').forEach(cb => {
        const row = cb.closest('tr');
        if (row.cells[3]) {
            const amountText = row.cells[3].textContent; // Amount column
            const amount = parseFloat(amountText.replace(/KES|,/g, '') || 0);
            sysTotal += amount;
        }
    });

    let bankTotal = 0;
    document.querySelectorAll('#bank-transactions-table .form-check-input:checked').forEach(cb => {
        const row = cb.closest('tr');
        if (row.cells[4]) {
            const amountText = row.cells[4].textContent; // Amount column
            const amount = parseFloat(amountText.replace(/KES|,/g, '') || 0);
            bankTotal += amount;
        }
    });

    const sysTotalBadge = document.getElementById('system-total-badge');
    if (sysTotalBadge) {
        const parts = sysTotalBadge.textContent.split(' | ');
        sysTotalBadge.textContent = `${parts[0]} | Selected: ${formatCurrency(sysTotal)}`;
    }

    const bankTotalBadge = document.getElementById('bank-total-badge');
    if (bankTotalBadge) {
        const parts = bankTotalBadge.textContent.split(' | ');
        bankTotalBadge.textContent = `${parts[0]} | Selected: ${formatCurrency(bankTotal)}`;
    }
}

// Attach functions to window for onclick handlers
if (typeof window !== 'undefined') {
    window.loadReconciliationData = loadReconciliationData;
    window.handleExcelUpload = handleExcelUpload;
    window.performBulkManualMatch = performBulkManualMatch;
    window.performManualMatch = performManualMatch;
    window.toggleReconciliationView = toggleReconciliationView;
    window.updateTransactionTables = updateTransactionTables;
    window.updateSelectedTotals = updateSelectedTotals;
}

export {
    initializeReconciliation,
    toggleReconciliationView,
    loadReconciliationData,
    handleExcelUpload,
    updateTransactionTables,
    performManualMatch,
    performBulkManualMatch
};