(() => {
  'use strict';

  const TREASURY_WALLET = '0xC6F86e170411182114FcCdb28793dC76B5e8D144';
  const BASE_USDC_CONTRACT = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
  const BASE_CHAIN_ID = '0x2105';
  const API_BASE = (window.location.hostname.endsWith('netlify.app') || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? ''
    : 'https://velqiris-acquisition.netlify.app';

  const PACKAGES = Object.create(null);
  let catalogReady = null;
  let currentItemKey = 'mcp_server';
  let currentOrderId = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function renderModularCatalog(products) {
    const grid = document.getElementById('modular-checkout-grid');
    if (!grid) return;
    grid.replaceChildren();
    for (const product of products) {
      const card = el('article', 'sku-card');
      const top = el('div');
      top.append(
        el('p', 'label', 'BASE USDC · INSTANT SIGNED ZIP'),
        el('h3', '', product.title),
        el('div', 'sku-price', `$${product.priceUsdc} USDC`),
        el('p', 'sku-desc', product.description),
        el('p', 'sku-meta', 'SKU: ' + product.sku + ' · Wallet-bound Base Mainnet verification')
      );
      const btn = el('button', 'button primary sku-buy-btn', `Buy & Download · ${product.priceUsdc} USDC`);
      btn.type = 'button';
      btn.addEventListener('click', () => openCheckout(product.sku, product.title, product.priceUsdc));
      card.append(top, btn);
      grid.appendChild(card);
    }
  }

  async function loadModularCatalog() {
    const grid = document.getElementById('modular-checkout-grid');
    if (!grid) return;
    const response = await fetch(`${API_BASE}/.netlify/functions/catalog`, { headers: { Accept: 'application/json' } });
    const data = await response.json();
    if (!response.ok || !data.ok || !Array.isArray(data.products)) {
      throw new Error('Verified product catalog is unavailable.');
    }
    if (
      data.network?.chainId !== 8453 ||
      data.settlement?.wallet?.toLowerCase() !== TREASURY_WALLET.toLowerCase() ||
      data.settlement?.contract?.toLowerCase() !== BASE_USDC_CONTRACT.toLowerCase()
    ) {
      throw new Error('Catalog settlement invariant mismatch. Checkout disabled.');
    }
    for (const product of data.products) {
      if (!/^[a-z0-9_]+$/.test(product.sku) || !Number.isSafeInteger(product.priceUsdc) || product.priceUsdc <= 0) {
        throw new Error('Catalog contains an invalid product.');
      }
      PACKAGES[product.sku] = { title: product.title, price: product.priceUsdc };
    }
    renderModularCatalog(data.products);
  }

  function setMsg(id, text, show) {
    const node = document.getElementById(id);
    if (!node) return;
    node.textContent = text || '';
    node.style.display = show ? 'block' : 'none';
  }

  async function openCheckout(itemKey, title, price) {
    await catalogReady;
    if (!Object.prototype.hasOwnProperty.call(PACKAGES, itemKey)) {
      alert('This item is not available for automated checkout. Contact chitara.trading@proton.me.');
      return;
    }
    currentItemKey = itemKey;
    currentOrderId = null;
    document.getElementById('modal-item-title').textContent = title;
    document.getElementById('modal-item-price').textContent = `$${price} USDC (Base Mainnet)`;
    document.getElementById('order-ref-display').textContent = 'Step 1: Enter or connect your payer Base wallet to create a wallet-bound order';
    document.getElementById('buyer-wallet-input').value = '';
    document.getElementById('tx-hash-input').value = '';
    document.getElementById('create-order-btn').textContent = '1. Create Wallet-Bound Order';
    document.getElementById('web3-pay-btn').textContent = 'Connect Wallet & Pay in Base USDC';
    setMsg('fulfillment-error', '', false);
    const resBox = document.getElementById('fulfillment-result');
    if (resBox) resBox.style.display = 'none';
    document.getElementById('checkout-modal').style.display = 'flex';

    if (typeof window.ethereum !== 'undefined' && window.ethereum.request) {
      window.ethereum.request({ method: 'eth_accounts' })
        .then((accounts) => {
          if (Array.isArray(accounts) && accounts[0] && /^0x[a-fA-F0-9]{40}$/.test(accounts[0])) {
            const input = document.getElementById('buyer-wallet-input');
            if (input && !input.value) {
              input.value = accounts[0];
              document.getElementById('order-ref-display').textContent = `Detected wallet · ${accounts[0].slice(0, 6)}…${accounts[0].slice(-4)}`;
            }
          }
        })
        .catch(() => {});
    }
  }

  async function createSecureOrder(walletOverride) {
    const walletInput = document.getElementById('buyer-wallet-input');
    const buyerWallet = (walletOverride || walletInput.value).trim();
    const button = document.getElementById('create-order-btn');
    setMsg('fulfillment-error', '', false);

    if (!/^0x[a-fA-F0-9]{40}$/.test(buyerWallet)) {
      setMsg('fulfillment-error', 'Enter a valid 0x Base payer wallet address (42 hex characters).', true);
      return null;
    }

    walletInput.value = buyerWallet;
    button.disabled = true;
    button.textContent = 'Creating signed order…';
    try {
      const response = await fetch(`${API_BASE}/.netlify/functions/order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sku: currentItemKey, buyerWallet })
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || data.error || 'Order creation failed');
      if (data.settlementWallet.toLowerCase() !== TREASURY_WALLET.toLowerCase() || data.chainId !== 8453) {
        throw new Error('Settlement invariant mismatch. Payment blocked.');
      }
      currentOrderId = data.orderId;
      document.getElementById('order-ref-display').textContent = `Order ready (60 min) · ${data.orderId.slice(0, 28)}…`;
      button.textContent = '✓ Order Created (Send USDC Now)';
      return data;
    } catch (err) {
      currentOrderId = null;
      setMsg('fulfillment-error', `Order creation failed: ${err.message}`, true);
      button.textContent = '1. Create Wallet-Bound Order';
      return null;
    } finally {
      button.disabled = false;
    }
  }

  async function payWithWeb3() {
    if (typeof window.ethereum === 'undefined') {
      const price = PACKAGES[currentItemKey]?.price || 49;
      setMsg('fulfillment-error', `No browser Web3 wallet detected. Create a wallet-bound order above and send ${price} USDC (Base) to ${TREASURY_WALLET}.`, true);
      return;
    }
    const btn = document.getElementById('web3-pay-btn');
    try {
      btn.textContent = 'Connecting wallet…';
      const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
      const from = Array.isArray(accounts) ? accounts[0] : null;
      if (!/^0x[a-fA-F0-9]{40}$/.test(from || '')) throw new Error('Wallet did not return a valid Base address.');
      const order = await createSecureOrder(from);
      if (!order) throw new Error('Could not create wallet-bound order.');

      try {
        await window.ethereum.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: BASE_CHAIN_ID }]
        });
      } catch (switchError) {
        if (switchError.code === 4902) {
          await window.ethereum.request({
            method: 'wallet_addEthereumChain',
            params: [{
              chainId: BASE_CHAIN_ID,
              chainName: 'Base Mainnet',
              nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
              rpcUrls: ['https://mainnet.base.org'],
              blockExplorerUrls: ['https://basescan.org']
            }]
          });
        }
      }

      const pkg = PACKAGES[currentItemKey];
      const toClean = TREASURY_WALLET.replace('0x', '').toLowerCase().padStart(64, '0');
      const amountAtomic = (BigInt(pkg.price) * BigInt(1000000)).toString(16).padStart(64, '0');
      const data = '0xa9059cbb' + toClean + amountAtomic;

      btn.textContent = 'Confirm transaction in wallet…';
      const txHash = await window.ethereum.request({
        method: 'eth_sendTransaction',
        params: [{ from, to: BASE_USDC_CONTRACT, data }]
      });
      btn.textContent = 'Submitted · verifying on Base…';
      document.getElementById('tx-hash-input').value = txHash;
      setTimeout(verifyAndFulfill, 5000);
    } catch (err) {
      setMsg('fulfillment-error', `Wallet transfer failed or cancelled: ${err.message || err}`, true);
      btn.textContent = 'Connect Wallet & Pay in Base USDC';
    }
  }

  async function verifyAndFulfill() {
    const txHash = document.getElementById('tx-hash-input').value.trim();
    const buyerEmail = document.getElementById('buyer-email-input').value.trim();
    const btn = document.getElementById('verify-fulfill-btn');
    setMsg('fulfillment-error', '', false);
    const resultBox = document.getElementById('fulfillment-result');
    if (resultBox) resultBox.style.display = 'none';

    if (!currentOrderId) {
      setMsg('fulfillment-error', 'Create your wallet-bound order (Step 1) before verifying a transaction.', true);
      return;
    }
    if (!/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
      setMsg('fulfillment-error', 'Invalid Base transaction hash (expected 0x + 64 hex chars).', true);
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Verifying on Base Mainnet…';
    try {
      const res = await fetch(`${API_BASE}/.netlify/functions/fulfill`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: currentOrderId, txHash, buyerEmail })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.message || data.error || 'Transaction verification rejected.');
      }
      document.getElementById('license-id-display').textContent = `License ID: ${data.licenseId}`;
      const dlBtn = document.getElementById('download-link-btn');
      dlBtn.href = data.downloadUrl.startsWith('http') ? data.downloadUrl : `${API_BASE}${data.downloadUrl}`;
      dlBtn.textContent = `Download ${data.packageName} (Signed Link)`;
      document.getElementById('license-cert-display').textContent = data.certificate;
      if (resultBox) resultBox.style.display = 'block';
    } catch (err) {
      setMsg('fulfillment-error', `Verification failed: ${err.message}`, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '3. Verify On-Chain & Unlock Download';
    }
  }

  // ---- 45-Product Library (synced from genesis-software-catalog) ----
  let allLibraryProducts = [];
  let activeCategory = 'ALL';

  function renderLibrary() {
    const grid = document.getElementById('genesis-library-grid');
    const countEl = document.getElementById('library-count-label');
    const searchInput = document.getElementById('library-search-input');
    if (!grid) return;

    const q = (searchInput ? searchInput.value : '').trim().toLowerCase();
    const filtered = allLibraryProducts.filter((p) => {
      const catOk = activeCategory === 'ALL' || p.category === activeCategory;
      if (!catOk) return false;
      if (!q) return true;
      return `${p.name} ${p.category} ${p.summary} ${p.repo} ${p.language}`.toLowerCase().includes(q);
    });

    if (countEl) countEl.textContent = `Showing ${filtered.length} of ${allLibraryProducts.length} verified packages ($19 – $549 USDC)`;
    grid.replaceChildren();

    for (const p of filtered) {
      const card = el('article', 'lib-card');
      const head = el('div', 'lib-head');
      head.append(
        el('span', 'lib-cat', `${p.category} · ${p.language}`),
        el('span', 'lib-price', `$${p.price_usd} USDC`)
      );
      const title = el('h3', 'lib-title', p.name);
      const desc = el('p', 'lib-desc', p.summary);
      const repoLine = el('div', 'lib-repo', `Repo: ${p.repo}`);

      const actions = el('div', 'lib-actions');
      const x402Url = p.channels?.x402?.url || `https://x402git.com/genesiscode2026/${p.repo}`;
      const gbUrl = p.channels?.gitbuyer?.url || `https://gitbuyer.com/r/genesiscode2026/${p.repo}`;

      const aX402 = el('a', 'button primary lib-btn', 'Buy on x402Git');
      aX402.href = x402Url;
      aX402.target = '_blank';
      aX402.rel = 'noopener';

      const aGb = el('a', 'button ghost lib-btn', 'GitBuyer');
      aGb.href = gbUrl;
      aGb.target = '_blank';
      aGb.rel = 'noopener';

      const aMail = el('a', 'button ghost lib-btn', 'Bundle / License');
      aMail.href = `mailto:chitara.trading@proton.me?subject=${encodeURIComponent(`VELQIRIS Package Inquiry: ${p.name} ($${p.price_usd})`)}&body=${encodeURIComponent(`Hello Velqiris,\n\nI would like to purchase or bundle:\n- Product: ${p.name} (${p.repo})\n- Listed Price: $${p.price_usd} USDC (Base)\n- Preferred Settlement: Base USDC / No-KYC Escrow\n`)}`;

      actions.append(aX402, aGb, aMail);
      card.append(head, title, desc, repoLine, actions);
      grid.appendChild(card);
    }
  }

  function renderCategoryFilters() {
    const bar = document.getElementById('library-filter-bar');
    if (!bar) return;
    bar.replaceChildren();
    const cats = ['ALL', ...Array.from(new Set(allLibraryProducts.map((p) => p.category))).sort()];
    for (const cat of cats) {
      const btn = el('button', cat === activeCategory ? 'filter-pill active' : 'filter-pill', cat === 'ALL' ? `All (${allLibraryProducts.length})` : cat);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        activeCategory = cat;
        renderCategoryFilters();
        renderLibrary();
      });
      bar.appendChild(btn);
    }
  }

  async function loadLibrary() {
    const grid = document.getElementById('genesis-library-grid');
    if (!grid) return;
    try {
      const res = await fetch('./catalog.json', { headers: { Accept: 'application/json' } });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.products)) throw new Error('Catalog JSON unavailable');
      allLibraryProducts = data.products;
      renderCategoryFilters();
      renderLibrary();
    } catch (err) {
      grid.textContent = `Could not load package library: ${err.message}`;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    catalogReady = loadModularCatalog().catch((err) => {
      const grid = document.getElementById('modular-checkout-grid');
      if (grid) grid.textContent = `Automated checkout unavailable: ${err.message}`;
    });
    loadLibrary();

    const searchInput = document.getElementById('library-search-input');
    if (searchInput) searchInput.addEventListener('input', renderLibrary);

    const closeBtn = document.getElementById('close-checkout-btn');
    if (closeBtn) closeBtn.addEventListener('click', () => { document.getElementById('checkout-modal').style.display = 'none'; });

    const modal = document.getElementById('checkout-modal');
    if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) modal.style.display = 'none'; });

    const createBtn = document.getElementById('create-order-btn');
    if (createBtn) createBtn.addEventListener('click', () => createSecureOrder());

    const web3Btn = document.getElementById('web3-pay-btn');
    if (web3Btn) web3Btn.addEventListener('click', payWithWeb3);

    const verifyBtn = document.getElementById('verify-fulfill-btn');
    if (verifyBtn) verifyBtn.addEventListener('click', verifyAndFulfill);

    const copyBtn = document.getElementById('copy-treasury-btn');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        if (!currentOrderId) {
          setMsg('fulfillment-error', 'Create Step 1 wallet-bound order before copying the treasury address.', true);
          return;
        }
        navigator.clipboard.writeText(TREASURY_WALLET).then(() => {
          copyBtn.textContent = '✓ Copied!';
          setTimeout(() => { copyBtn.textContent = 'Copy Base Treasury'; }, 2000);
        });
      });
    }
  });
})();
