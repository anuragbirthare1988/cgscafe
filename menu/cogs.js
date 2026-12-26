let ingredientDatabase = [];
let availableCategories = [];
let allLoadedItems = [];
let canViewCostPricing = false;

let activeDropdownInput = null;
let activeDropdownMatches = [];
let activeDropdownIndex = -1;
let draggedIngredientRow = null;

let hasAnyUnsavedChanges = false;
window.hasAnyUnsavedChanges = false;
let modalInitialState = '';
let originalBaseMargin = null;
let originalCopiedName = '';
let isRecipeSavedInModal = false;
let pendingSsotTargets = [];
let isSavingStock = false;

const STOCK_LOCAL_STORAGE_KEY = 'cgs_ingredient_stocks';
const cardInitialStates = new Map();

function notifyUnsavedStateUpdated(message) {
  window.hasAnyUnsavedChanges = Boolean(hasAnyUnsavedChanges);
  if (typeof window.syncFixedWarningBanner === 'function') {
    window.syncFixedWarningBanner(message);
  }
}

function readLocalStockMap() {
  try {
    const raw = localStorage.getItem(STOCK_LOCAL_STORAGE_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw);
    const map = new Map();
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        const key = String(k || '').trim().toLowerCase();
        const bq = parseFloat(v?.bulk_qty) || 0;
        const bc = parseFloat(v?.bulk_cost) || 0;
        if (key && (bq > 0 || bc > 0)) {
          map.set(key, { bulk_qty: bq, bulk_cost: bc });
        }
      }
    }
    return map;
  } catch (_) {
    return new Map();
  }
}

function writeLocalStockMap(entries) {
  try {
    const obj = {};
    for (const ing of entries) {
      const key = String(ing?.name || '').trim().toLowerCase();
      if (!key) continue;
      obj[key] = {
        bulk_qty: parseFloat(ing.bulk_qty) || 0,
        bulk_cost: parseFloat(ing.bulk_cost) || 0
      };
    }
    localStorage.setItem(STOCK_LOCAL_STORAGE_KEY, JSON.stringify(obj));
  } catch (_) {}
}

function toCamelCase(str) {
  if (!str) return '';
  return str.toLowerCase().split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeWysiwygHtml(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (/<(strong|em|u|b|i|ul|ol|li|p|br|div)\b/i.test(raw)) {
    return raw;
  }
  return raw
    .split('\n')
    .filter(line => line.trim().length > 0)
    .map(line => `<p>${escapeHtml(line.trim())}</p>`)
    .join('');
}

function getWysiwygPlainText(editor) {
  if (!editor) return '';
  return (editor.innerText || editor.textContent || '').trim();
}

function updateWysiwygPlaceholder(editor) {
  if (!editor) return;
  const hasContent = getWysiwygPlainText(editor).length > 0 || Boolean(editor.querySelector('ul, ol, li, img'));
  editor.setAttribute('data-empty', hasContent ? 'false' : 'true');
}

function refreshWysiwygEditors(root = document) {
  root.querySelectorAll('.cgs-wysiwyg-editor').forEach(editor => {
    updateWysiwygPlaceholder(editor);
  });
}

function runWysiwygCommand(btn, command) {
  const editor = btn.closest('.cgs-prep-stage')?.querySelector('.cgs-wysiwyg-editor');
  if (!editor || editor.getAttribute('contenteditable') !== 'true') return;
  editor.focus();
  if (command === 'bullet') {
    document.execCommand('insertUnorderedList', false, null);
  } else {
    document.execCommand(command, false, null);
  }
  updateWysiwygPlaceholder(editor);
  markUnsaved(editor);
}

function handleLiveCamelCase(inputElement) {
  const start = inputElement.selectionStart;
  const end = inputElement.selectionEnd;
  const rawValue = inputElement.value;

  let formatted = toCamelCase(rawValue);
  if (rawValue.endsWith(' ') && !formatted.endsWith(' ')) {
    formatted += ' ';
  }

  if (inputElement.value !== formatted) {
    inputElement.value = formatted;
    try {
      inputElement.setSelectionRange(start, end);
    } catch (_) {}
  }
}

function handlePrepStepPhoto(input) {
  if (!input.files || !input.files[0]) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    const thumb = input.closest('.cgs-prep-stage')?.querySelector('.cgs-prep-thumb');
    if (thumb) {
      thumb.innerHTML = `<img src="${e.target.result}" alt="Prep step reference" style="width:130px;height:130px;object-fit:cover;" />`;
      thumb.setAttribute('data-image-url', e.target.result);
    }
    markUnsaved(input);
  };
  reader.readAsDataURL(input.files[0]);
}

function clearPrepStepPhoto(btn) {
  const stage = btn.closest('.cgs-prep-stage');
  const thumb = stage?.querySelector('.cgs-prep-thumb');
  const fileInput = stage?.querySelector('.prep-step-photo-input');
  if (thumb) {
    thumb.innerHTML = '<span>No Image</span>';
    thumb.setAttribute('data-image-url', '');
  }
  if (fileInput) fileInput.value = '';
  markUnsaved(btn);
}

function buildPrepStageHtml({ stepNum, label, value, placeholder, stepClass, imageUrl = '', isEditing = false }) {
  const htmlContent = normalizeWysiwygHtml(value || '');
  const isEmpty = getWysiwygPlainText((() => {
    const d = document.createElement('div');
    d.innerHTML = htmlContent;
    return d;
  })()).length === 0;
  const safeImg = escapeHtml(imageUrl || '');
  const thumbInner = safeImg
    ? `<img src="${safeImg}" alt="Prep reference" style="width:130px;height:130px;object-fit:cover;" />`
    : '<span>No Image</span>';

  return `
    <div class="cgs-prep-stage" data-step="${stepNum}">
      <span class="cgs-prep-stage-label">${label}</span>
      <div class="cgs-prep-toolbar">
        <button type="button" class="cgs-fmt-btn prep-fmt-btn" ${isEditing ? '' : 'disabled'} title="Bold" onclick="runWysiwygCommand(this, 'bold')"><strong>B</strong></button>
        <button type="button" class="cgs-fmt-btn prep-fmt-btn" ${isEditing ? '' : 'disabled'} title="Italic" onclick="runWysiwygCommand(this, 'italic')"><em>I</em></button>
        <button type="button" class="cgs-fmt-btn prep-fmt-btn" ${isEditing ? '' : 'disabled'} title="Underline" onclick="runWysiwygCommand(this, 'underline')"><u>U</u></button>
        <button type="button" class="cgs-fmt-btn prep-fmt-btn" ${isEditing ? '' : 'disabled'} title="Bullet List" onclick="runWysiwygCommand(this, 'bullet')">&bull; List</button>
      </div>
      <div
        class="cgs-wysiwyg-editor ${stepClass}"
        contenteditable="${isEditing ? 'true' : 'false'}"
        data-placeholder="${escapeHtml(placeholder)}"
        data-empty="${isEmpty ? 'true' : 'false'}"
        oninput="updateWysiwygPlaceholder(this); markUnsaved(this);"
      >${htmlContent}</div>
      <div class="cgs-prep-photo-box">
        <div class="cgs-prep-thumb" data-image-url="${safeImg}" onclick="openPhotoModal(this)" title="Click to zoom step photo">
          ${thumbInner}
        </div>
        <div style="display:flex; flex-direction:column; gap:6px;">
          <input type="file" class="cgs-photo-input prep-step-photo-input" accept="image/*" onchange="handlePrepStepPhoto(this)" />
          <button type="button" class="cgs-action-btn prep-photo-btn" ${isEditing ? '' : 'disabled'} onclick="this.previousElementSibling.click()">${safeImg ? 'Replace' : '+ Photo'}</button>
          <button type="button" class="cgs-action-btn prep-photo-clear-btn" ${isEditing ? '' : 'disabled'} onclick="clearPrepStepPhoto(this)" title="Remove photo">Remove</button>
        </div>
      </div>
    </div>
  `;
}

window.addEventListener('beforeunload', function (e) {
  if (hasAnyUnsavedChanges) {
    e.preventDefault();
    e.returnValue = '';
  }
});

window.addEventListener('scroll', function () {
  if (activeDropdownInput) positionFloatingDropdown(activeDropdownInput);
  notifyUnsavedStateUpdated();
}, true);

window.addEventListener('resize', function () {
  if (activeDropdownInput) positionFloatingDropdown(activeDropdownInput);
  notifyUnsavedStateUpdated();
});

document.addEventListener('click', function (e) {
  if (
    !e.target.closest('.autocomplete-wrapper') &&
    !e.target.closest('#floatingIngDropdown') &&
    !e.target.closest('#ingredientStockModal')
  ) {
    hideFloatingDropdown();
  }
});

function hideFloatingDropdown() {
  const dd = document.getElementById('floatingIngDropdown');
  if (dd) {
    dd.style.display = 'none';
    dd.innerHTML = '';
  }
  activeDropdownInput = null;
  activeDropdownMatches = [];
  activeDropdownIndex = -1;
}

function positionFloatingDropdown(inputElement) {
  const dd = document.getElementById('floatingIngDropdown');
  if (!dd || !inputElement) return;
  const rect = inputElement.getBoundingClientRect();
  dd.style.left = `${Math.max(8, rect.left)}px`;
  dd.style.top = `${rect.bottom + 3}px`;
  dd.style.width = `${Math.max(220, rect.width)}px`;
}

function filterRecipes() {
  const query = document.getElementById('menuSearch').value.toLowerCase().trim();
  document.querySelectorAll('.cgs-cost-card').forEach(card => {
    const name = (card.getAttribute('data-recipe-name') || '').toLowerCase();
    const category = (card.getAttribute('data-category') || '').toLowerCase();
    card.style.display = (name.includes(query) || category.includes(query)) ? 'block' : 'none';
  });
}

function highlightAndFocusRecipeCard(itemId, recipeName = '') {
  const cards = Array.from(document.querySelectorAll('.cgs-cost-card'));
  let targetCard = itemId
    ? cards.find(c => String(c.getAttribute('data-item-id') || '') === String(itemId))
    : null;

  if (!targetCard && recipeName) {
    const targetLower = String(recipeName).trim().toLowerCase();
    targetCard = cards.find(c =>
      (c.getAttribute('data-recipe-name') || '').trim().toLowerCase() === targetLower
    );
  }

  if (!targetCard) return;

  targetCard.style.display = 'block';
  document.querySelectorAll('.cgs-cost-card.cgs-card-highlight').forEach(c => {
    c.classList.remove('cgs-card-highlight');
  });

  targetCard.classList.add('cgs-card-highlight');
  targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' });

  const titleEl = targetCard.querySelector('.cgs-recipe-title');
  if (titleEl) {
    titleEl.setAttribute('tabindex', '-1');
    titleEl.focus({ preventScroll: true });
  }

  setTimeout(() => {
    targetCard.classList.remove('cgs-card-highlight');
  }, 4200);
}

function roundUpFriendly(val) {
  return Math.ceil(val / 5) * 5;
}

function getEffectiveMarginPct() {
  if (window.liveBaseMargin !== undefined && window.liveBaseMargin !== null && !isNaN(window.liveBaseMargin)) {
    return Number(window.liveBaseMargin);
  }
  if (originalBaseMargin !== null && originalBaseMargin !== undefined && !isNaN(originalBaseMargin)) {
    return Number(originalBaseMargin);
  }
  return null;
}

function calculatePriceFromCost(totalRecipeCost, customMarginNum = null) {
  const activeMargin = getEffectiveMarginPct();
  const hasMargin = activeMargin !== null && activeMargin > 0 && activeMargin < 100;
  const basePrice = (totalRecipeCost > 0 && hasMargin)
    ? roundUpFriendly(totalRecipeCost / (1 - activeMargin / 100))
    : 0;

  const hasValidCustomMargin = customMarginNum !== null && !isNaN(customMarginNum) && customMarginNum > 0 && customMarginNum < 100;
  const customPrice = (hasValidCustomMargin && totalRecipeCost > 0)
    ? roundUpFriendly(totalRecipeCost / (1 - customMarginNum / 100))
    : 0;

  const useCustom = customPrice > basePrice;
  const finalPrice = useCustom ? customPrice : basePrice;

  return {
    totalRecipeCost: Number(totalRecipeCost.toFixed(2)),
    hasMargin,
    basePrice,
    customMargin: hasValidCustomMargin ? customMarginNum : null,
    customPrice,
    useCustom,
    finalPrice
  };
}

function computeCardPricing(card) {
  if (!canViewCostPricing) {
    return {
      totalRecipeCost: 0,
      hasMargin: false,
      basePrice: 0,
      customMargin: null,
      customPrice: 0,
      useCustom: false,
      finalPrice: 0
    };
  }

  let totalRecipeCost = 0;
  card.querySelectorAll('.ingredient-tbody tr').forEach(row => {
    const usedQty = parseFloat(row.querySelector('.ing-serving-qty')?.value) || 0;
    const bulkQty = parseFloat(row.querySelector('.ing-bulk-qty')?.value) || 0;
    const bulkCost = parseFloat(row.querySelector('.ing-bulk-cost')?.value) || 0;
    const rowTotal = (bulkQty > 0 && bulkCost > 0 && usedQty > 0) ? (bulkCost / bulkQty) * usedQty : 0;

    const totalCostCell = row.querySelector('.ing-total-cost');
    if (totalCostCell) totalCostCell.innerText = rowTotal.toFixed(2);
    totalRecipeCost += rowTotal;
  });

  const marginInput = card.querySelector('.custom-margin-input');
  const rawMarginStr = marginInput ? String(marginInput.value || '').trim() : '';
  const customMarginNum = rawMarginStr !== '' ? parseFloat(rawMarginStr) : null;

  return calculatePriceFromCost(totalRecipeCost, customMarginNum);
}

function updateCardVisuals(card) {
  if (!canViewCostPricing) return;

  const pricing = computeCardPricing(card);

  const recipeCostEl = card.querySelector('.total-recipe-cost');
  if (recipeCostEl) {
    recipeCostEl.innerText = pricing.totalRecipeCost > 0 ? `₹ ${pricing.totalRecipeCost.toFixed(2)}` : '₹ 0.00';
  }

  const autoRoundEl = card.querySelector('.auto-round-price');
  const autoRawEl = card.querySelector('.auto-raw-price');
  if (pricing.totalRecipeCost > 0 && pricing.hasMargin) {
    if (autoRoundEl) autoRoundEl.innerText = `₹ ${pricing.basePrice}`;
    if (autoRawEl) autoRawEl.innerText = `(Cost: ₹ ${pricing.totalRecipeCost.toFixed(2)})`;
  } else {
    if (autoRoundEl) autoRoundEl.innerText = pricing.totalRecipeCost > 0 ? '⚠️ Margin Not Set' : '₹ 0';
    if (autoRawEl) autoRawEl.innerText = '';
  }

  const derivedCustomEl = card.querySelector('.derived-custom-price');
  if (derivedCustomEl) {
    derivedCustomEl.innerText = pricing.customPrice > 0 ? `₹ ${pricing.customPrice}` : '—';
  }

  const showBaseTick = !pricing.useCustom && pricing.basePrice > 0;
  const showCustomTick = pricing.useCustom && pricing.customPrice > 0;

  card.querySelector('.base-price-tick')?.classList.toggle('inactive', !showBaseTick);
  card.querySelector('.custom-price-tick')?.classList.toggle('inactive', !showCustomTick);
  card.querySelector('.base-price-block')?.classList.toggle('highlight-price', showBaseTick);
  card.querySelector('.custom-price-block')?.classList.toggle('highlight-price', showCustomTick);
}

function calculateAll() {
  if (!canViewCostPricing) return;
  document.querySelectorAll('.cgs-cost-card').forEach(card => updateCardVisuals(card));
}

function captureCardState(card) {
  const inputs = card.querySelectorAll('input:not(#menuSearch):not(#baseMarginInput)');
  const stateValues = {};
  inputs.forEach((input, index) => {
    stateValues[index] = input.type === 'file' ? input.files : (input.type === 'checkbox' ? input.checked : input.value);
  });
  cardInitialStates.set(card, {
    inputs: stateValues,
    tbody: card.querySelector('.ingredient-tbody').innerHTML,
    thumb: card.querySelector('.cgs-photo-thumb').innerHTML,
    editorsHtml: Array.from(card.querySelectorAll('.cgs-wysiwyg-editor')).map(el => el.innerHTML),
    stepThumbs: Array.from(card.querySelectorAll('.cgs-prep-thumb')).map(el => el.innerHTML)
  });
}

function hasCardStateChanged(card) {
  const initial = cardInitialStates.get(card);
  if (!initial) return false;

  let changed = false;
  card.querySelectorAll('input:not(#menuSearch):not(#baseMarginInput)').forEach((input, index) => {
    if (input.classList.contains('hide-costs-print-chk')) return;
    const val = input.type === 'file' ? input.files : (input.type === 'checkbox' ? input.checked : input.value);
    if (initial.inputs[index] !== val) changed = true;
  });

  if (initial.tbody !== card.querySelector('.ingredient-tbody').innerHTML) changed = true;
  if (initial.thumb !== card.querySelector('.cgs-photo-thumb').innerHTML) changed = true;

  const currentEditors = Array.from(card.querySelectorAll('.cgs-wysiwyg-editor')).map(el => el.innerHTML);
  if (JSON.stringify(initial.editorsHtml || []) !== JSON.stringify(currentEditors)) changed = true;

  const currentStepThumbs = Array.from(card.querySelectorAll('.cgs-prep-thumb')).map(el => el.innerHTML);
  if (JSON.stringify(initial.stepThumbs || []) !== JSON.stringify(currentStepThumbs)) changed = true;

  return changed;
}

function markUnsaved(element) {
  const card = element.closest('.cgs-cost-card');
  if (card) {
    const indicator = card.querySelector('.unsaved-indicator');
    if (indicator) indicator.style.display = hasCardStateChanged(card) ? 'inline-flex' : 'none';
    updateCardVisuals(card);
  }
  updateGlobalUnsavedState();
}

function updateGlobalUnsavedState() {
  let remaining = false;
  let dirtyCardTitle = '';
  document.querySelectorAll('.cgs-cost-card .unsaved-indicator').forEach(ind => {
    if (ind.style.display === 'inline-flex') {
      remaining = true;
      if (!dirtyCardTitle) {
        dirtyCardTitle = ind.closest('.cgs-cost-card')?.querySelector('.cgs-recipe-title')?.textContent?.trim() || '';
      }
    }
  });

  let marginChanged = false;
  if (canViewCostPricing) {
    const val = parseInt(document.getElementById('baseMarginInput')?.value.trim() || '', 10);
    if (!isNaN(val) && val !== originalBaseMargin) {
      remaining = true;
      marginChanged = true;
    }
  }

  hasAnyUnsavedChanges = remaining;
  const msg = dirtyCardTitle
    ? `● Unsaved changes in "${dirtyCardTitle}" — save before leaving`
    : marginChanged
      ? '● Unsaved Base Margin changes — click Save to apply'
      : '● You have unsaved changes';
  notifyUnsavedStateUpdated(msg);
}

function handleBaseMarginInput(input) {
  if (!canViewCostPricing) return;
  input.value = input.value.replace(/[^0-9]/g, '');

  const saveBtn = document.getElementById('saveMarginBtn');
  const cancelBtn = document.getElementById('cancelMarginBtn');
  let val = parseInt(input.value, 10);
  const isEmpty = input.value.trim() === '' || isNaN(val);

  if (!isEmpty && val >= 100) {
    val = 99;
    input.value = 99;
  }

  if (isEmpty) {
    input.style.backgroundColor = 'rgba(255, 193, 7, 0.15)';
    input.style.border = '1px dashed #ffc107';
    input.style.color = '#ffc107';
    window.liveBaseMargin = null;
  } else {
    input.style.backgroundColor = 'transparent';
    input.style.border = 'none';
    input.style.color = '#fff';
    window.liveBaseMargin = val;
  }

  const isChanged = !isEmpty && val !== originalBaseMargin;

  if (saveBtn && cancelBtn) {
    saveBtn.disabled = !isChanged || isEmpty;
    saveBtn.style.cursor = (!isChanged || isEmpty) ? 'not-allowed' : 'pointer';
    saveBtn.style.opacity = (!isChanged || isEmpty) ? '0.4' : '1';

    cancelBtn.disabled = isEmpty && originalBaseMargin === null;
    cancelBtn.style.cursor = cancelBtn.disabled ? 'not-allowed' : 'pointer';
    cancelBtn.style.opacity = cancelBtn.disabled ? '0.4' : '1';
  }

  const marginIndicator = document.getElementById('unsaved-global-changes');
  if (marginIndicator) {
    marginIndicator.innerText = isChanged ? '● Unsaved Global Changes' : '';
    marginIndicator.style.display = isChanged ? 'inline-flex' : 'none';
    marginIndicator.style.marginRight = isChanged ? '12px' : '0';
  }

  updateGlobalUnsavedState();
  calculateAll();
}

function handleCustomMarginInput(input) {
  if (!canViewCostPricing) return;
  input.value = input.value.replace(/[^0-9]/g, '');
  const val = parseInt(input.value, 10);
  if (!isNaN(val) && val >= 100) input.value = 99;
  markUnsaved(input);
}

function clearUnsaved(card) {
  const indicator = card.querySelector('.unsaved-indicator');
  if (indicator) indicator.style.display = 'none';
  updateGlobalUnsavedState();
}

function printRecipeCard(btn) {
  const card = btn.closest('.cgs-cost-card');
  const hideChk = card?.querySelector('.hide-costs-print-chk');
  const shouldHideCosts = !canViewCostPricing || (hideChk ? hideChk.checked : true);

  document.body.classList.toggle('print-hide-costs', shouldHideCosts);
  if (card) {
    document.body.classList.add('printing-single-card');
    card.classList.add('print-target-card');
  }

  window.print();

  setTimeout(() => {
    document.body.classList.remove('printing-single-card');
    if (card) card.classList.remove('print-target-card');
  }, 250);
}

function printRecipeBook() {
  document.body.classList.add('print-hide-costs', 'printing-recipe-book');
  window.print();
  setTimeout(() => {
    document.body.classList.remove('printing-recipe-book');
  }, 250);
}

function setCardEditingState(card, nowEditing) {
  card.querySelectorAll('input:not(#menuSearch):not(#baseMarginInput):not(.hide-costs-print-chk):not(.cgs-ssot-locked)').forEach(input => {
    input.disabled = !nowEditing;
  });
  card.querySelectorAll('.cgs-ssot-locked').forEach(input => {
    input.disabled = true;
    input.title = 'Managed via 📦 Manage Ingredients & Bulk Stock (SSOT)';
  });
  card.querySelectorAll('.row-del-btn, .prep-fmt-btn, .prep-photo-btn, .prep-photo-clear-btn').forEach(b => {
    b.disabled = !nowEditing;
  });
  card.querySelectorAll('.cgs-wysiwyg-editor').forEach(editor => {
    editor.setAttribute('contenteditable', nowEditing ? 'true' : 'false');
    updateWysiwygPlaceholder(editor);
  });

  const addIngBtn = card.querySelector('.add-ing-btn');
  const cancelBtn = card.querySelector('.cancel-recipe-btn');
  const uploadLabel = card.querySelector('.cgs-photo-upload-label');
  if (addIngBtn) addIngBtn.disabled = !nowEditing;
  if (cancelBtn) cancelBtn.style.display = nowEditing ? 'inline-block' : 'none';
  if (uploadLabel) uploadLabel.style.display = nowEditing ? 'block' : 'none';
}

async function toggleEditRecipe(btn) {
  const card = btn.closest('.cgs-cost-card');
  const isEditing = btn.classList.contains('editing');

  if (!isEditing) {
    const activeEditBtn = document.querySelector('.edit-recipe-btn.editing');
    if (activeEditBtn && activeEditBtn !== btn) {
      alert('Please save or close the currently active editing item first. Only a single menu item can allow editing at a time.');
      return;
    }
    captureCardState(card);
  }

  const nowEditing = btn.classList.toggle('editing');
  setCardEditingState(card, nowEditing);

  if (nowEditing) {
    btn.innerHTML = '💾';
    btn.title = 'Save Recipe';
    btn.style.color = '#8fd18a';
  } else {
    hideFloatingDropdown();
    const saved = await saveRecipeToSupabase(card);
    if (!saved) {
      btn.classList.add('editing');
      setCardEditingState(card, true);
      btn.innerHTML = '💾';
      btn.title = 'Save Recipe';
      btn.style.color = '#8fd18a';
      return;
    }
    btn.innerHTML = '✏️';
    btn.title = 'Edit Recipe';
    btn.style.color = '';
    clearUnsaved(card);
    calculateAll();
  }
}

async function loadBaseMarginFromSupabase() {
  if (!canViewCostPricing || typeof supabaseClient === 'undefined') return;
  try {
    const { data, error } = await supabaseClient
      .from('app_settings')
      .select('base_margin')
      .eq('id', 1);

    if (error) return;

    const fetchedMargin = Array.isArray(data) && data.length > 0 ? data[0].base_margin : data?.base_margin;
    const input = document.getElementById('baseMarginInput');

    if (fetchedMargin !== null && fetchedMargin !== undefined && !isNaN(fetchedMargin)) {
      originalBaseMargin = parseFloat(fetchedMargin);
      if (input) input.value = originalBaseMargin;
    } else {
      originalBaseMargin = null;
      if (input) input.value = '';
    }

    if (input) handleBaseMarginInput(input);
    calculateAll();
  } catch (e) {
    console.warn('Could not load base margin:', e);
  }
}

function cancelBaseMarginChange() {
  if (!canViewCostPricing) return;
  const input = document.getElementById('baseMarginInput');
  input.value = originalBaseMargin !== null ? originalBaseMargin : '';
  window.liveBaseMargin = originalBaseMargin;
  handleBaseMarginInput(input);
}

async function saveBaseMargin() {
  if (!canViewCostPricing) return;
  const input = document.getElementById('baseMarginInput');
  const newMargin = parseFloat(input.value);

  if (isNaN(newMargin) || newMargin <= 0 || newMargin >= 100) {
    alert('Please enter a valid margin between 1% and 99%.');
    return;
  }

  originalBaseMargin = newMargin;
  window.liveBaseMargin = newMargin;
  handleBaseMarginInput(input);

  if (typeof supabaseClient !== 'undefined') {
    await supabaseClient
      .from('app_settings')
      .upsert([{ id: 1, base_margin: newMargin, updated_at: new Date().toISOString() }], { onConflict: 'id' });

    const itemUpdates = [];
    for (const card of document.querySelectorAll('.cgs-cost-card')) {
      updateCardVisuals(card);
      const itemId = card.getAttribute('data-item-id');
      if (!itemId || itemId.startsWith('temp_')) continue;
      const pricing = computeCardPricing(card);
      itemUpdates.push(
        supabaseClient
          .from('items')
          .update({
            base_price: pricing.basePrice,
            display_price: pricing.finalPrice,
            updated_at: new Date().toISOString()
          })
          .eq('id', itemId)
      );
    }
    if (itemUpdates.length > 0) await Promise.all(itemUpdates);
  }

  calculateAll();
  alert(`Base margin updated to ${newMargin}%.`);
}

function collectRecipePayload(card, recipeName) {
  const servingSize = (card.querySelector('.recipe-serving-size-input')?.value || '').trim();
  const ed1 = card.querySelector('.prep-step-1');
  const ed2 = card.querySelector('.prep-step-2');
  const ed3 = card.querySelector('.prep-step-3');

  const prepStep1 = getWysiwygPlainText(ed1);
  const prepStep2 = getWysiwygPlainText(ed2);
  const prepStep3 = getWysiwygPlainText(ed3);

  const prepHtml1 = prepStep1 ? (ed1?.innerHTML || '') : '';
  const prepHtml2 = prepStep2 ? (ed2?.innerHTML || '') : '';
  const prepHtml3 = prepStep3 ? (ed3?.innerHTML || '') : '';

  const stepThumbs = card.querySelectorAll('.cgs-prep-thumb');

  const ingredientsJson = [];
  card.querySelectorAll('.ingredient-tbody tr').forEach(row => {
    const ingName = (row.querySelector('.ing-name-input')?.value || '').trim();
    const ingKey = ingName.toLowerCase();
    const dbIng = ingredientDatabase.find(i => i.name === ingKey);
    const usedQty = parseFloat(row.querySelector('.ing-serving-qty')?.value) || 0;
    const bulkQty = dbIng ? (parseFloat(dbIng.bulk_qty) || 0) : (parseFloat(row.querySelector('.ing-bulk-qty')?.value) || 0);
    const bulkCost = dbIng ? (parseFloat(dbIng.bulk_cost) || 0) : (parseFloat(row.querySelector('.ing-bulk-cost')?.value) || 0);
    const rowTotal = (bulkQty > 0 && bulkCost > 0 && usedQty > 0)
      ? Number(((bulkCost / bulkQty) * usedQty).toFixed(2))
      : 0;

    if (ingName) {
      const entry = { name: ingName, used_qty: usedQty };
      if (canViewCostPricing) {
        entry.bulk_qty = bulkQty;
        entry.bulk_cost = bulkCost;
        entry.total_cost = rowTotal;
      }
      ingredientsJson.push(entry);
    }
  });

  const payload = {
    name: recipeName,
    ingredients_json: ingredientsJson,
    qty: servingSize,
    prep_method: {
      prep: prepHtml1,
      make: prepHtml2,
      plating: prepHtml3,
      prep_text: prepStep1,
      make_text: prepStep2,
      plating_text: prepStep3,
      prep_image: stepThumbs[0]?.getAttribute('data-image-url') || '',
      make_image: stepThumbs[1]?.getAttribute('data-image-url') || '',
      plating_image: stepThumbs[2]?.getAttribute('data-image-url') || ''
    },
    updated_at: new Date().toISOString()
  };

  if (canViewCostPricing) {
    const pricing = computeCardPricing(card);
    payload.total_cost = pricing.totalRecipeCost;
    payload.base_price = pricing.basePrice;
    payload.custom_margin = pricing.customMargin;
    payload.display_price = pricing.finalPrice;
  }

  return payload;
}

function applyCascadeIngredientUpdatesToLoadedItems(currentItemId, changedIngredientMap) {
  for (const item of allLoadedItems) {
    if (!item?.id || item.id === currentItemId) continue;
    let list = item.ingredients_json;
    if (typeof list === 'string') {
      try { list = JSON.parse(list); } catch (_) { list = []; }
    }
    if (!Array.isArray(list)) continue;

    let itemChanged = false;
    let newTotalCost = 0;

    const updatedList = list.map(ing => {
      const key = String(ing?.name || '').trim().toLowerCase();
      const usedQty = parseFloat(ing?.used_qty) || 0;
      let bulkQty = parseFloat(ing?.bulk_qty) || 0;
      let bulkCost = parseFloat(ing?.bulk_cost) || 0;

      if (key && changedIngredientMap.has(key)) {
        const latestRate = changedIngredientMap.get(key);
        bulkQty = latestRate.bulk_qty;
        bulkCost = latestRate.bulk_cost;
        itemChanged = true;
      }

      const rowTotal = (bulkQty > 0 && bulkCost > 0 && usedQty > 0)
        ? Number(((bulkCost / bulkQty) * usedQty).toFixed(2))
        : 0;
      newTotalCost += rowTotal;

      return {
        ...ing,
        used_qty: usedQty,
        bulk_qty: bulkQty,
        bulk_cost: bulkCost,
        total_cost: rowTotal
      };
    });

    if (itemChanged) {
      const roundedCost = Number(newTotalCost.toFixed(2));
      const marginVal = (item.custom_margin !== null && item.custom_margin !== undefined && Number(item.custom_margin) > 0)
        ? Number(item.custom_margin)
        : null;
      const pricing = calculatePriceFromCost(roundedCost, marginVal);

      item.ingredients_json = updatedList;
      item.total_cost = roundedCost;
      item.base_price = pricing.basePrice;
      item.display_price = pricing.finalPrice;
      item.updated_at = new Date().toISOString();
    }
  }
}

async function persistAffectedItemsToSupabase(affectedItems) {
  if (!Array.isArray(affectedItems) || affectedItems.length === 0) return;
  await Promise.all(
    affectedItems.map(item =>
      supabaseClient
        .from('items')
        .update({
          ingredients_json: item.ingredients_json,
          total_cost: item.total_cost,
          base_price: item.base_price,
          display_price: item.display_price,
          updated_at: item.updated_at
        })
        .eq('id', item.id)
    )
  );
}

async function saveRecipeToSupabase(target) {
  if (typeof supabaseClient === 'undefined') return false;
  const card = target instanceof Element
    ? (target.classList.contains('cgs-cost-card') ? target : target.closest('.cgs-cost-card'))
    : null;
  if (!card) return false;

  const itemId = card.getAttribute('data-item-id');
  const isTemporary = !itemId || itemId.startsWith('temp_');
  const recipeName = (card.querySelector('.cgs-recipe-title')?.textContent || card.getAttribute('data-recipe-name') || '').trim();

  if (!recipeName) {
    alert('Recipe name cannot be empty.');
    return false;
  }

  let nameExists = false;
  document.querySelectorAll('.cgs-cost-card').forEach(c => {
    if (c !== card) {
      const cName = (c.querySelector('.cgs-recipe-title')?.textContent || c.getAttribute('data-recipe-name') || '').trim();
      if (cName && cName.toLowerCase() === recipeName.toLowerCase()) nameExists = true;
    }
  });

  if (nameExists) {
    alert(`A recipe with the name "${recipeName}" already exists!`);
    return false;
  }

  const statusEl = card.querySelector('.cgs-sync-status');
  if (statusEl) statusEl.textContent = 'Saving...';

  const payload = collectRecipePayload(card, recipeName);
  let error = null;
  let savedData = null;

  if (isTemporary) {
    const res = await supabaseClient.from('items').insert([payload]).select();
    error = res.error;
    savedData = res.data;
  } else {
    const res = await supabaseClient.from('items').update(payload).eq('id', itemId).select();
    error = res.error;
    savedData = res.data;
  }

  if (error) {
    if (statusEl) statusEl.textContent = 'Save error';
    alert('Failed to save recipe changes: ' + error.message);
    return false;
  }

  const resolvedId = isTemporary ? (savedData?.[0]?.id || itemId) : itemId;
  if (isTemporary && savedData?.[0]?.id) {
    card.setAttribute('data-item-id', savedData[0].id);
  }

  const existingIdx = allLoadedItems.findIndex(i => i.id === resolvedId);
  const updatedItemRecord = {
    ...(existingIdx >= 0 ? allLoadedItems[existingIdx] : {}),
    ...payload,
    id: resolvedId
  };
  if (existingIdx >= 0) {
    allLoadedItems[existingIdx] = updatedItemRecord;
  } else if (resolvedId) {
    allLoadedItems.push(updatedItemRecord);
  }

  const marginInput = card.querySelector('.custom-margin-input');
  if (marginInput && payload.custom_margin === null) marginInput.value = '';

  card.setAttribute('data-recipe-name', recipeName);
  card.classList.remove('unsaved');
  clearUnsaved(card);
  updateCardVisuals(card);
  captureCardState(card);

  if (statusEl && canViewCostPricing) {
    statusEl.textContent = `Saved (Cost ₹${(payload.total_cost || 0).toFixed(2)} • Price ₹${payload.display_price || 0})`;
  } else if (statusEl) {
    statusEl.textContent = 'Saved';
  }

  alert('Recipe saved successfully!');
  return true;
}

function cancelEditRecipe(btn) {
  hideFloatingDropdown();
  const card = btn.closest('.cgs-cost-card');
  const initial = cardInitialStates.get(card);

  if (initial) {
    card.querySelector('.ingredient-tbody').innerHTML = initial.tbody;
    card.querySelector('.cgs-photo-thumb').innerHTML = initial.thumb;

    const currentEditors = card.querySelectorAll('.cgs-wysiwyg-editor');
    (initial.editorsHtml || []).forEach((html, idx) => {
      if (currentEditors[idx]) {
        currentEditors[idx].innerHTML = html;
        updateWysiwygPlaceholder(currentEditors[idx]);
      }
    });

    const currentStepThumbs = card.querySelectorAll('.cgs-prep-thumb');
    (initial.stepThumbs || []).forEach((html, idx) => {
      if (currentStepThumbs[idx]) {
        currentStepThumbs[idx].innerHTML = html;
        const img = currentStepThumbs[idx].querySelector('img');
        currentStepThumbs[idx].setAttribute('data-image-url', img ? img.src : '');
      }
    });

    card.querySelectorAll('input:not(#menuSearch):not(#baseMarginInput)').forEach((input, index) => {
      if (input.type !== 'file' && !input.classList.contains('hide-costs-print-chk')) {
        input.value = initial.inputs[index];
      }
    });
  }

  const editBtn = card.querySelector('.edit-recipe-btn');
  editBtn.classList.remove('editing');
  editBtn.innerHTML = '✏️';
  editBtn.title = 'Edit Recipe';
  editBtn.style.color = '';

  setCardEditingState(card, false);
  clearUnsaved(card);
  calculateAll();
}

function handlePhotoUpload(input) {
  if (!input.files?.[0]) return;
  const reader = new FileReader();
  reader.onload = function (e) {
    const thumb = input.closest('.cgs-top-summary-grid')?.querySelector('.cgs-photo-thumb');
    if (thumb) {
      thumb.innerHTML = `<img src="${e.target.result}" style="width:100%; height:100%; object-fit:cover;">`;
    }
    markUnsaved(input);
  };
  reader.readAsDataURL(input.files[0]);
}

function openPhotoModal(thumbDiv) {
  const img = thumbDiv.querySelector('img');
  if (!img) return;
  document.getElementById('modalImage').src = img.src;
  document.getElementById('photoModal').style.display = 'flex';
}

function closePhotoModal() {
  document.getElementById('photoModal').style.display = 'none';
}

async function loadIngredientsMaster(itemsList = []) {
  if (typeof supabaseClient === 'undefined') return;
  const { data, error } = await supabaseClient
    .from('ingredients')
    .select('name, bulk_qty, bulk_cost')
    .order('name', { ascending: true });

  const latestFromItems = new Map();
  if (Array.isArray(itemsList)) {
    for (const item of itemsList) {
      let list = item?.ingredients_json;
      if (typeof list === 'string') {
        try { list = JSON.parse(list); } catch (_) { list = []; }
      }
      if (!Array.isArray(list)) continue;
      for (const ing of list) {
        const key = String(ing?.name || '').trim().toLowerCase();
        const bq = parseFloat(ing?.bulk_qty);
        const bc = parseFloat(ing?.bulk_cost);
        if (key && !isNaN(bq) && bq > 0 && !isNaN(bc) && bc > 0) {
          latestFromItems.set(key, { bulk_qty: bq, bulk_cost: bc });
        }
      }
    }
  }

  const localStockMap = readLocalStockMap();

  if (!error && Array.isArray(data)) {
    ingredientDatabase = data.map(row => {
      const name = String(row.name || '').trim().toLowerCase();
      const dbQty = parseFloat(row.bulk_qty) || 0;
      const dbCost = parseFloat(row.bulk_cost) || 0;
      const fromItem = latestFromItems.get(name);
      const fromLocal = localStockMap.get(name);

      const resolvedQty = dbQty > 0 ? dbQty : (fromLocal?.bulk_qty ?? fromItem?.bulk_qty ?? 0);
      const resolvedCost = dbCost > 0 ? dbCost : (fromLocal?.bulk_cost ?? fromItem?.bulk_cost ?? 0);

      return {
        name,
        bulk_qty: canViewCostPricing ? resolvedQty : 0,
        bulk_cost: canViewCostPricing ? resolvedCost : 0
      };
    });

    if (canViewCostPricing) {
      writeLocalStockMap(ingredientDatabase);
    }
  }
}

function isIngredientAlreadyInRecipe(card, ingredientLower, excludeInput = null) {
  if (!card || !ingredientLower) return false;
  for (const inp of card.querySelectorAll('.ingredient-tbody .ing-name-input')) {
    if (inp !== excludeInput && (inp.value || '').trim().toLowerCase() === ingredientLower) {
      return true;
    }
  }
  return false;
}

function applySsotIngredientToRow(row, ingObj) {
  if (!row || !ingObj) return;
  const nameInput = row.querySelector('.ing-name-input');
  const bulkQtyInput = row.querySelector('.ing-bulk-qty');
  const bulkCostInput = row.querySelector('.ing-bulk-cost');
  const delBtn = row.querySelector('.ing-delete-db-btn');

  if (nameInput) nameInput.value = toCamelCase(ingObj.name);
  if (delBtn) delBtn.style.display = 'block';
  if (canViewCostPricing) {
    if (bulkQtyInput) bulkQtyInput.value = ingObj.bulk_qty > 0 ? ingObj.bulk_qty : '';
    if (bulkCostInput) bulkCostInput.value = ingObj.bulk_cost > 0 ? ingObj.bulk_cost : '';
  }
}

async function promptNewIngredientSsot(inputElement, rawName) {
  const nameFormatted = String(rawName || '').trim().toLowerCase();
  if (!nameFormatted) return;

  const card = inputElement.closest('.cgs-cost-card');
  const row = inputElement.closest('tr');
  if (isIngredientAlreadyInRecipe(card, nameFormatted, inputElement)) {
    alert(`"${toCamelCase(nameFormatted)}" is already added to this recipe.`);
    inputElement.value = '';
    hideFloatingDropdown();
    return;
  }

  hideFloatingDropdown();

  if (!canViewCostPricing) {
    if (typeof supabaseClient !== 'undefined') {
      const { error } = await supabaseClient
        .from('ingredients')
        .upsert([{ name: nameFormatted, bulk_qty: 0, bulk_cost: 0 }], { onConflict: 'name' });
      if (error) {
        alert('Failed to save ingredient: ' + error.message);
        return;
      }
    }
    if (!ingredientDatabase.some(i => i.name === nameFormatted)) {
      ingredientDatabase.push({ name: nameFormatted, bulk_qty: 0, bulk_cost: 0 });
    }
    applySsotIngredientToRow(row, { name: nameFormatted, bulk_qty: 0, bulk_cost: 0 });
    markUnsaved(inputElement);
    return;
  }

  pendingSsotTargets = pendingSsotTargets.filter(t => t.row !== row);
  pendingSsotTargets.push({
    ingredientName: nameFormatted,
    inputElement,
    row
  });
  openIngredientStockModal({ prefillIngredientName: nameFormatted });
}

function selectIngredientMatch(inputElement, matchObj) {
  const card = inputElement.closest('.cgs-cost-card');
  if (isIngredientAlreadyInRecipe(card, matchObj.name, inputElement)) {
    alert(`"${toCamelCase(matchObj.name)}" is already added to this recipe.`);
    inputElement.value = '';
    hideFloatingDropdown();
    return;
  }

  const row = inputElement.closest('tr');
  applySsotIngredientToRow(row, matchObj);

  hideFloatingDropdown();
  markUnsaved(inputElement);
  calculateAll();
}

function renderFloatingDropdown(inputElement, matches, selectedIdx = -1, newIngredientQuery = '') {
  const dd = document.getElementById('floatingIngDropdown');
  if (!dd) return;

  activeDropdownInput = inputElement;
  activeDropdownMatches = matches;
  activeDropdownIndex = selectedIdx;

  const hasAddOption = Boolean(newIngredientQuery);
  if ((!matches || matches.length === 0) && !hasAddOption) {
    dd.style.display = 'none';
    dd.innerHTML = '';
    return;
  }

  positionFloatingDropdown(inputElement);
  dd.style.display = 'block';
  dd.innerHTML = '';

  if (hasAddOption) {
    const addDiv = document.createElement('div');
    addDiv.className = 'autocomplete-add-option';
    addDiv.textContent = `+ Add "${toCamelCase(newIngredientQuery)}" to SSOT Stock`;
    addDiv.onmousedown = e => e.preventDefault();
    addDiv.onclick = () => promptNewIngredientSsot(inputElement, newIngredientQuery);
    dd.appendChild(addDiv);
  }

  matches.forEach((matchObj, idx) => {
    const div = document.createElement('div');
    div.className = `autocomplete-item${idx === selectedIdx ? ' active' : ''}`;
    div.innerText = toCamelCase(matchObj.name);
    div.onmousedown = e => e.preventDefault();
    div.onclick = () => selectIngredientMatch(inputElement, matchObj);
    dd.appendChild(div);
  });

  dd.querySelector('.autocomplete-item.active')?.scrollIntoView({ block: 'nearest' });
}

function handleAutocomplete(inputElement) {
  const card = inputElement.closest('.cgs-cost-card');
  const deleteDbBtn = inputElement.closest('.autocomplete-wrapper')?.querySelector('.ing-delete-db-btn');

  const rawText = inputElement.value.trim();
  const query = rawText.toLowerCase();
  if (query && isIngredientAlreadyInRecipe(card, query, inputElement)) {
    alert(`"${toCamelCase(query)}" is already added to this recipe.`);
    inputElement.value = '';
    hideFloatingDropdown();
    return;
  }

  const matchedIng = ingredientDatabase.find(item => item.name === query);
  if (deleteDbBtn) deleteDbBtn.style.display = matchedIng ? 'block' : 'none';

  if (matchedIng && canViewCostPricing) {
    applySsotIngredientToRow(inputElement.closest('tr'), matchedIng);
  }

  const matches = query.length === 0
    ? ingredientDatabase
    : ingredientDatabase.filter(item => item.name.includes(query));

  const newQuery = (query.length > 0 && !matchedIng) ? rawText : '';
  renderFloatingDropdown(inputElement, matches, matches.length > 0 ? 0 : -1, newQuery);
}

function handleBlur(inputElement) {
  const card = inputElement.closest('.cgs-cost-card');
  const deleteDbBtn = inputElement.closest('.autocomplete-wrapper')?.querySelector('.ing-delete-db-btn');

  setTimeout(() => {
    const activeEl = document.activeElement;
    if (
      (activeEl && activeEl.closest('#floatingIngDropdown')) ||
      document.getElementById('ingredientStockModal')?.style.display === 'flex'
    ) {
      return;
    }
    if (activeDropdownInput === inputElement) hideFloatingDropdown();

    const val = inputElement.value.trim().toLowerCase();
    if (!val) return;

    if (isIngredientAlreadyInRecipe(card, val, inputElement)) {
      alert(`"${toCamelCase(val)}" is already added to this recipe.`);
      inputElement.value = '';
      return;
    }

    const matchedDbItem = ingredientDatabase.find(item => item.name === val);
    if (matchedDbItem) {
      if (deleteDbBtn) deleteDbBtn.style.display = 'block';
      applySsotIngredientToRow(inputElement.closest('tr'), matchedDbItem);
      markUnsaved(inputElement);
      calculateAll();
      return;
    }

    const partialMatches = ingredientDatabase.filter(item => item.name.includes(val));
    if (partialMatches.length === 1) {
      selectIngredientMatch(inputElement, partialMatches[0]);
      return;
    }

    promptNewIngredientSsot(inputElement, val);
  }, 180);
}

function handleKeyNavigation(event, inputElement) {
  const card = inputElement.closest('.cgs-cost-card');
  const dd = document.getElementById('floatingIngDropdown');
  const isOpen = dd && dd.style.display === 'block' && activeDropdownInput === inputElement;

  if (event.key === 'ArrowDown' && isOpen && activeDropdownMatches.length > 0) {
    event.preventDefault();
    renderFloatingDropdown(inputElement, activeDropdownMatches, (activeDropdownIndex + 1) % activeDropdownMatches.length);
    return;
  }

  if (event.key === 'ArrowUp' && isOpen && activeDropdownMatches.length > 0) {
    event.preventDefault();
    renderFloatingDropdown(inputElement, activeDropdownMatches, (activeDropdownIndex - 1 + activeDropdownMatches.length) % activeDropdownMatches.length);
    return;
  }

  if (event.key === 'Enter' || event.key === 'Tab') {
    if (isOpen && activeDropdownIndex >= 0 && activeDropdownMatches[activeDropdownIndex]) {
      const chosen = activeDropdownMatches[activeDropdownIndex];
      const typedLower = inputElement.value.trim().toLowerCase();
      if (typedLower === chosen.name || activeDropdownMatches.length === 1 || event.key === 'Enter') {
        if (event.key === 'Enter') event.preventDefault();
        selectIngredientMatch(inputElement, chosen);
        return;
      }
    }

    const val = inputElement.value.trim().toLowerCase();
    if (val) {
      if (isIngredientAlreadyInRecipe(card, val, inputElement)) {
        event.preventDefault();
        alert(`"${toCamelCase(val)}" is already added to this recipe.`);
        inputElement.value = '';
        hideFloatingDropdown();
        return;
      }

      const exactMatch = ingredientDatabase.find(i => i.name === val);
      const partialMatches = exactMatch ? [exactMatch] : ingredientDatabase.filter(i => i.name.includes(val));
      if (partialMatches.length === 1) {
        if (event.key === 'Enter') event.preventDefault();
        selectIngredientMatch(inputElement, partialMatches[0]);
        return;
      }

      if (event.key === 'Enter') {
        event.preventDefault();
        promptNewIngredientSsot(inputElement, val);
      }
    }
  } else if (event.key === 'Escape' && isOpen) {
    hideFloatingDropdown();
    event.stopPropagation();
  }
}

async function confirmDeleteFromDatabase(btn) {
  const wrapper = btn.closest('.autocomplete-wrapper');
  const input = wrapper.querySelector('.ing-name-input');
  const ingredientName = input.value.trim().toLowerCase();

  if (!confirm(`Delete "${toCamelCase(ingredientName)}" from the database?`)) return;

  if (typeof supabaseClient !== 'undefined') {
    const { error } = await supabaseClient.from('ingredients').delete().eq('name', ingredientName);
    if (error) {
      alert('Failed to delete from database.');
      return;
    }
  }

  ingredientDatabase = ingredientDatabase.filter(item => item.name !== ingredientName);
  writeLocalStockMap(ingredientDatabase);
  btn.style.display = 'none';
  input.value = '';
  markUnsaved(input);
  calculateAll();
}

function handleIngredientDragStart(event, row) {
  const isEditing = row.closest('.cgs-cost-card')?.querySelector('.edit-recipe-btn')?.classList.contains('editing');
  if (!isEditing) {
    event.preventDefault();
    return;
  }
  draggedIngredientRow = row;
  row.classList.add('dragging');
  event.dataTransfer.effectAllowed = 'move';
}

function handleIngredientDragOver(event, targetRow) {
  if (!draggedIngredientRow || draggedIngredientRow === targetRow) return;
  if (draggedIngredientRow.closest('.ingredient-tbody') !== targetRow.closest('.ingredient-tbody')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  targetRow.classList.add('drag-over');
}

function handleIngredientDragLeave(targetRow) {
  targetRow.classList.remove('drag-over');
}

function handleIngredientDrop(event, targetRow) {
  event.preventDefault();
  targetRow.classList.remove('drag-over');
  if (!draggedIngredientRow || draggedIngredientRow === targetRow) return;
  const tbody = targetRow.closest('.ingredient-tbody');
  if (!tbody || draggedIngredientRow.closest('.ingredient-tbody') !== tbody) return;

  const rect = targetRow.getBoundingClientRect();
  if (event.clientY > rect.top + rect.height / 2) {
    targetRow.after(draggedIngredientRow);
  } else {
    targetRow.before(draggedIngredientRow);
  }

  draggedIngredientRow.classList.remove('dragging');
  const card = targetRow.closest('.cgs-cost-card');
  draggedIngredientRow = null;

  if (card) {
    markUnsaved(targetRow);
    calculateAll();
  }
}

function handleIngredientDragEnd(row) {
  row.classList.remove('dragging');
  row.closest('.ingredient-tbody')?.querySelectorAll('tr').forEach(r => r.classList.remove('drag-over'));
  draggedIngredientRow = null;
}

function buildIngredientRowHtml(ing = {}, disabledAttr = 'disabled') {
  const ingName = toCamelCase(ing.name || '');
  const ingKey = (ing.name || '').trim().toLowerCase();
  const dbIng = ingredientDatabase.find(i => i.name === ingKey);

  const usedQty = ing.used_qty !== undefined && ing.used_qty !== null ? ing.used_qty : '';
  const rawBulkQty = dbIng ? dbIng.bulk_qty : ing.bulk_qty;
  const rawBulkCost = dbIng ? dbIng.bulk_cost : ing.bulk_cost;
  const bulkQty = canViewCostPricing && rawBulkQty !== undefined && rawBulkQty !== null && parseFloat(rawBulkQty) > 0 ? rawBulkQty : '';
  const bulkCost = canViewCostPricing && rawBulkCost !== undefined && rawBulkCost !== null && parseFloat(rawBulkCost) > 0 ? rawBulkCost : '';

  const parsedUsed = parseFloat(usedQty) || 0;
  const parsedBulkQty = parseFloat(bulkQty) || 0;
  const parsedBulkCost = parseFloat(bulkCost) || 0;
  const computedRowTotal = (parsedBulkQty > 0 && parsedBulkCost > 0 && parsedUsed > 0)
    ? (parsedBulkCost / parsedBulkQty) * parsedUsed
    : (parseFloat(ing.total_cost) || 0);
  const rowTotal = canViewCostPricing ? computedRowTotal.toFixed(2) : '0.00';

  const costCellsHtml = canViewCostPricing ? `
    <td class="cost-only"><input type="number" class="cgs-table-input ing-bulk-qty cgs-ssot-locked" value="${bulkQty}" placeholder="SSOT" disabled title="Managed via 📦 Manage Ingredients & Bulk Stock (SSOT)"></td>
    <td class="cost-only"><input type="number" step="0.01" class="cgs-table-input ing-bulk-cost cgs-ssot-locked" value="${bulkCost}" placeholder="SSOT" disabled title="Managed via 📦 Manage Ingredients & Bulk Stock (SSOT)"></td>
    <td class="ing-total-cost cost-only">${rowTotal}</td>
  ` : '';

  return `
    <tr class="cgs-ing-row"
        draggable="true"
        ondragstart="handleIngredientDragStart(event, this)"
        ondragover="handleIngredientDragOver(event, this)"
        ondragleave="handleIngredientDragLeave(this)"
        ondrop="handleIngredientDrop(event, this)"
        ondragend="handleIngredientDragEnd(this)">
      <td style="text-align:center;"><span class="cgs-drag-handle" title="Drag to reorder ingredient">⋮⋮</span></td>
      <td>
        <div class="autocomplete-wrapper">
          <input type="text" class="cgs-table-input ing-name-input" placeholder="Type ingredient..." value="${escapeHtml(ingName)}" ${disabledAttr} oninput="markUnsaved(this); handleLiveCamelCase(this); handleAutocomplete(this)" onfocus="handleAutocomplete(this)" onblur="handleBlur(this)" onkeydown="handleKeyNavigation(event, this)">
          <button type="button" class="ing-delete-db-btn" title="Delete from Database" onclick="confirmDeleteFromDatabase(this)" style="display:${ingName ? 'block' : 'none'};">🗑️</button>
        </div>
      </td>
      <td><input type="number" class="cgs-table-input ing-serving-qty" value="${usedQty}" placeholder="0" ${disabledAttr} oninput="markUnsaved(this); calculateAll()"></td>
      ${costCellsHtml}
      <td><button class="cgs-action-btn row-del-btn" ${disabledAttr} onclick="removeRow(this)">🗑️</button></td>
    </tr>
  `;
}

function addIngredientRow(button) {
  const card = button.closest('.cgs-cost-card');
  const tbody = card.querySelector('.ingredient-tbody');
  const isEditing = card.querySelector('.edit-recipe-btn').classList.contains('editing');

  const tempWrapper = document.createElement('tbody');
  tempWrapper.innerHTML = buildIngredientRowHtml({}, isEditing ? '' : 'disabled');
  const newRow = tempWrapper.firstElementChild;
  tbody.appendChild(newRow);
  newRow.querySelector('.ing-name-input')?.focus();

  markUnsaved(button);
  calculateAll();
}

function removeRow(btn) {
  const row = btn.closest('tr');
  const tbody = row.closest('.ingredient-tbody');
  const ingredientName = toCamelCase((row.querySelector('.ing-name-input')?.value || '').trim());

  if (tbody.rows.length <= 1) {
    alert('A recipe must have at least one ingredient row.');
    return;
  }

  if (confirm(`Remove ${ingredientName ? `"${ingredientName}"` : 'this ingredient row'}?`)) {
    row.remove();
    markUnsaved(btn);
    calculateAll();
  }
}

function getAddItemSnapshot() {
  return {
    name: (document.getElementById('newItemName')?.value || '').trim(),
    categoryId: document.getElementById('newItemCategory')?.value || '',
    qty: (document.getElementById('newItemQty')?.value || '').trim(),
    desc: (document.getElementById('newItemDesc')?.value || '').trim(),
    prep1: getWysiwygPlainText(document.getElementById('newItemPrep1')),
    prep2: getWysiwygPlainText(document.getElementById('newItemPrep2')),
    prep3: getWysiwygPlainText(document.getElementById('newItemPrep3'))
  };
}

function openAddNewItemModal() {
  const modal = document.getElementById('addItemModal');
  const body = document.getElementById('addItemModalBody');
  const saveBtn = document.getElementById('saveNewItemBtn');
  if (!modal || !body) return;

  const catOptions = availableCategories.length > 0
    ? availableCategories.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.sub_category_name || c.super_category || 'General')}</option>`).join('')
    : `<option value="">General</option>`;

  body.innerHTML = `
    <div class="cgs-modal-grid-2">
      <div class="cgs-modal-field">
        <label>Item Name *</label>
        <input type="text" id="newItemName" class="cgs-table-input" placeholder="e.g., Cold Coffee Classic" oninput="handleLiveCamelCase(this)" />
      </div>
      <div class="cgs-modal-field">
        <label>Category</label>
        <select id="newItemCategory" class="cgs-table-input">${catOptions}</select>
      </div>
    </div>
    <div class="cgs-modal-grid-2">
      <div class="cgs-modal-field">
        <label>Serving Size (Yield)</label>
        <input type="text" id="newItemQty" class="cgs-table-input" placeholder="e.g., 300 ML" />
      </div>
      <div class="cgs-modal-field">
        <label>Print / Menu Description</label>
        <input type="text" id="newItemDesc" class="cgs-table-input" placeholder="Short description for menu & POS" />
      </div>
    </div>
    <div class="cgs-modal-field">
      <label>Prep Method (Stage 1 • Stage 2 • Stage 3)</label>
      <div class="cgs-modal-grid-2">
        <div class="cgs-wysiwyg-editor" id="newItemPrep1" contenteditable="true" data-empty="true" data-placeholder="1. Raw prep & base..." oninput="updateWysiwygPlaceholder(this)"></div>
        <div class="cgs-wysiwyg-editor" id="newItemPrep2" contenteditable="true" data-empty="true" data-placeholder="2. Make / grill / blend..." oninput="updateWysiwygPlaceholder(this)"></div>
      </div>
      <div class="cgs-wysiwyg-editor" id="newItemPrep3" contenteditable="true" data-empty="true" data-placeholder="3. Plating & presentation..." style="margin-top:8px;" oninput="updateWysiwygPlaceholder(this)"></div>
    </div>
  `;

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.style.cursor = 'not-allowed';
    saveBtn.style.opacity = '0.4';
  }

  modal.style.display = 'flex';
  refreshWysiwygEditors(body);

  if (typeof window.initAddItemDirtyGuard === 'function') {
    window.initAddItemDirtyGuard(() => {
      const snap = getAddItemSnapshot();
      return snap.name ? snap : { __emptyName: true, ...snap };
    });
  }
}

function closeAddNewItemModal() {
  const modal = document.getElementById('addItemModal');
  if (modal) modal.style.display = 'none';
}

async function saveNewMenuItemFromModal() {
  const itemName = (document.getElementById('newItemName')?.value || '').trim();
  if (!itemName) {
    alert('Please enter an item name.');
    return;
  }

  const ed1 = document.getElementById('newItemPrep1');
  const ed2 = document.getElementById('newItemPrep2');
  const ed3 = document.getElementById('newItemPrep3');
  const p1 = getWysiwygPlainText(ed1);
  const p2 = getWysiwygPlainText(ed2);
  const p3 = getWysiwygPlainText(ed3);

  const payload = {
    name: itemName,
    category_id: document.getElementById('newItemCategory')?.value || null,
    qty: (document.getElementById('newItemQty')?.value || '').trim(),
    description: (document.getElementById('newItemDesc')?.value || '').trim(),
    ingredients_json: [],
    prep_method: {
      prep: p1 ? (ed1?.innerHTML || '') : '',
      make: p2 ? (ed2?.innerHTML || '') : '',
      plating: p3 ? (ed3?.innerHTML || '') : '',
      prep_text: p1,
      make_text: p2,
      plating_text: p3
    },
    is_hidden: false,
    updated_at: new Date().toISOString()
  };

  let createdId = null;
  if (typeof supabaseClient !== 'undefined') {
    const { data, error } = await supabaseClient.from('items').insert([payload]).select();
    if (error) {
      alert('Failed to create item: ' + error.message);
      return;
    }
    createdId = data?.[0]?.id || null;
  }

  closeAddNewItemModal();
  await loadMenuFromSupabase(createdId, itemName);
}

function areAllSsotRowsFilled() {
  const rows = Array.from(document.querySelectorAll('#ingredientStockTableBody tr'));
  if (rows.length === 0) return true;
  return rows.every(row => {
    const name = (row.querySelector('.modal-ing-name')?.value || '').trim();
    const qtyStr = (row.querySelector('.modal-bulk-qty')?.value || '').trim();
    const costStr = (row.querySelector('.modal-bulk-cost')?.value || '').trim();
    const qty = parseFloat(qtyStr);
    const cost = parseFloat(costStr);
    return Boolean(name) && !isNaN(qty) && qty > 0 && !isNaN(cost) && cost > 0;
  });
}

function updateSsotAddButtonState() {
  const addBtn = document.getElementById('ssotAddTopBtn');
  if (!addBtn) return;
  const allFilled = areAllSsotRowsFilled() && !isSavingStock;
  addBtn.disabled = !allFilled;
  addBtn.style.opacity = allFilled ? '1' : '0.45';
  addBtn.style.cursor = allFilled ? 'pointer' : 'not-allowed';
  addBtn.title = allFilled
    ? 'Add another ingredient to SSOT stock'
    : 'Fill all ingredient rows (name, bulk qty, and bulk cost) before adding another row';
}

function setStockModalSavingState(saving, statusText = '') {
  isSavingStock = Boolean(saving);
  const saveBtn = document.getElementById('saveAllStockBtn');
  const cancelBtn = document.getElementById('ssotCancelBtn');
  const closeBtn = document.getElementById('ssotCloseXBtn');
  const statusEl = document.getElementById('ssotSaveStatus');

  if (saveBtn) {
    saveBtn.disabled = isSavingStock;
    saveBtn.style.opacity = isSavingStock ? '0.6' : '1';
    saveBtn.style.cursor = isSavingStock ? 'not-allowed' : 'pointer';
    saveBtn.textContent = isSavingStock ? 'Saving...' : 'Save All Stock';
  }
  if (cancelBtn) cancelBtn.disabled = isSavingStock;
  if (closeBtn) closeBtn.disabled = isSavingStock;
  if (statusEl) statusEl.textContent = statusText || '';
  updateSsotAddButtonState();
}

function initIngredientStockModal() {
  if (!canViewCostPricing || document.getElementById('ingredientStockModal')) return;

  const modalHtml = `
    <div id="ingredientStockModal" style="display:none; position:fixed; top:0; left:0; width:100vw; height:100vh; background:rgba(0,0,0,0.85); backdrop-filter: blur(6px); z-index:1000000; justify-content:center; align-items:center; padding:18px; box-sizing:border-box;">
      <div style="background:#2f2723; width:96vw; height:94vh; max-height:94vh; max-width:1460px; border:1px solid #52443b; border-radius:12px; padding:24px 32px; display:flex; flex-direction:column; color:#fff; box-shadow:0 24px 60px rgba(0,0,0,0.85);">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; border-bottom:1px solid #52443b; padding-bottom:12px; gap:12px; flex-wrap:wrap;">
          <div>
            <h3 style="margin:0; font-size:1.2rem; font-weight:600; color:#dcbf92;">📦 Manage Ingredients & Bulk Stock (SSOT)</h3>
            <div id="ssotModalSubtitle" style="font-size:0.8rem; color:#c2b4a2; margin-top:4px;">Single source of truth for ingredient bulk quantity and cost across all recipes.</div>
          </div>
          <div style="display:flex; align-items:center; gap:12px;">
            <button type="button" id="ssotAddTopBtn" onclick="addSsotStockRow()" style="padding:7px 14px; background:#382f2a; color:#dcbf92; border:1px dashed #cfa96d; border-radius:4px; cursor:pointer; font-weight:600; font-size:0.82rem;">+ Add Ingredient</button>
            <button type="button" id="ssotCloseXBtn" onclick="closeIngredientStockModal()" style="background:none; border:none; font-size:1.6rem; cursor:pointer; color:#c2b4a2;">&times;</button>
          </div>
        </div>
        <div id="ssotTableScrollContainer" style="overflow-y:auto; flex:1; margin-bottom:16px; padding-right:4px;">
          <table style="width:100%; border-collapse:collapse; font-size:0.85rem;">
            <thead>
              <tr style="background:#433832; color:#c2b4a2; text-align:left;">
                <th style="padding:12px 14px; border-bottom:2px solid #52443b; width:35%;">Ingredient Name</th>
                <th style="padding:12px 14px; border-bottom:2px solid #52443b; width:25%;">Bulk Qty (gm/ml/pc)</th>
                <th style="padding:12px 14px; border-bottom:2px solid #52443b; width:25%;">Bulk Cost (₹)</th>
                <th style="padding:12px 14px; border-bottom:2px solid #52443b; width:15%;">Action</th>
              </tr>
            </thead>
            <tbody id="ingredientStockTableBody"></tbody>
          </table>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; border-top:1px solid #52443b; padding-top:12px; flex-wrap:wrap;">
          <span id="ssotSaveStatus" style="font-size:0.82rem; color:#dcbf92;"></span>
          <div style="display:flex; gap:12px;">
            <button type="button" id="ssotCancelBtn" onclick="closeIngredientStockModal()" style="padding:8px 18px; background:#433832; color:#f6efe6; border:1px solid #52443b; border-radius:4px; cursor:pointer; font-size:0.85rem;">Cancel</button>
            <button type="button" id="saveAllStockBtn" onclick="saveIngredientStockChanges()" style="padding:8px 20px; background:#cfa96d; color:#1f1917; border:none; border-radius:4px; cursor:pointer; font-weight:700; font-size:0.85rem;">Save All Stock</button>
          </div>
        </div>
      </div>
    </div>
  `;
  document.body.insertAdjacentHTML('beforeend', modalHtml);
}

function addSsotStockRow(prefill = { name: '', bulk_qty: '', bulk_cost: '' }, focusName = true) {
  if (!areAllSsotRowsFilled()) {
    updateSsotAddButtonState();
    return;
  }
  const tbody = document.getElementById('ingredientStockTableBody');
  if (!tbody) return;
  tbody.insertAdjacentHTML('beforeend', buildStockRowHtml(prefill, true));
  updateSsotAddButtonState();
  const lastRow = tbody.lastElementChild;
  if (lastRow) {
    lastRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (focusName) {
      lastRow.querySelector('.modal-ing-name')?.focus();
    }
  }
}

function getModalCurrentStateString() {
  return Array.from(document.querySelectorAll('#ingredientStockTableBody tr')).map(row => {
    const name = row.querySelector('.modal-ing-name')?.value.trim() || '';
    const qty = row.querySelector('.modal-bulk-qty')?.value || '';
    const cost = row.querySelector('.modal-bulk-cost')?.value || '';
    return `${name}|${qty}|${cost}`;
  }).join('||');
}

function buildStockRowHtml(ing, isNewFocus = false) {
  const highlightStyle = isNewFocus
    ? 'background:rgba(207, 169, 109, 0.14); border-left:3px solid #dcbf92;'
    : '';
  return `
    <tr style="${highlightStyle}">
      <td style="padding:8px 14px; border-bottom:1px solid #52443b;">
        <input type="text" class="modal-ing-name" data-original-name="${escapeHtml(ing.name)}" value="${escapeHtml(toCamelCase(ing.name))}" oninput="handleLiveCamelCase(this); updateSsotAddButtonState();" placeholder="Enter ingredient name" style="width:100%; padding:6px 10px; background:#1f1917; color:#fff; border:1px solid ${isNewFocus ? '#dcbf92' : '#52443b'}; border-radius:4px; font-size:0.85rem;">
      </td>
      <td style="padding:8px 14px; border-bottom:1px solid #52443b;">
        <input type="number" class="modal-bulk-qty" value="${ing.bulk_qty || ''}" oninput="updateSsotAddButtonState();" placeholder="Enter bulk qty" style="width:100%; padding:6px 10px; background:#1f1917; color:#fff; border:1px solid ${isNewFocus ? '#dcbf92' : '#52443b'}; border-radius:4px; font-size:0.85rem;">
      </td>
      <td style="padding:8px 14px; border-bottom:1px solid #52443b;">
        <input type="number" step="0.01" class="modal-bulk-cost" value="${ing.bulk_cost || ''}" oninput="updateSsotAddButtonState();" placeholder="Enter bulk cost (₹)" style="width:100%; padding:6px 10px; background:#1f1917; color:#fff; border:1px solid ${isNewFocus ? '#dcbf92' : '#52443b'}; border-radius:4px; font-size:0.85rem;">
      </td>
      <td style="padding:8px 14px; border-bottom:1px solid #52443b;">
        <button type="button" onclick="if (confirm('Remove this ingredient?')) { this.closest('tr').remove(); updateSsotAddButtonState(); }" style="background:none; border:none; cursor:pointer; font-size:1rem; padding:4px;">🗑️</button>
      </td>
    </tr>
  `;
}

function openIngredientStockModal(options = {}) {
  if (!canViewCostPricing) return;
  initIngredientStockModal();
  const tbody = document.getElementById('ingredientStockTableBody');
  const subtitle = document.getElementById('ssotModalSubtitle');
  const statusEl = document.getElementById('ssotSaveStatus');
  if (statusEl) statusEl.textContent = '';

  const prefillLower = String(options.prefillIngredientName || '').trim().toLowerCase();
  const rowsToRender = [];

  if (prefillLower && !ingredientDatabase.some(i => i.name === prefillLower)) {
    rowsToRender.push({ name: prefillLower, bulk_qty: '', bulk_cost: '', _isNew: true });
    if (subtitle) {
      subtitle.textContent = `New ingredient "${toCamelCase(prefillLower)}" detected — enter its Bulk Qty and Bulk Cost, or click "+ Add Ingredient" to add more.`;
    }
  } else if (subtitle) {
    subtitle.textContent = 'Single source of truth for ingredient bulk quantity and cost across all recipes.';
  }

  ingredientDatabase.forEach(ing => {
    rowsToRender.push({ ...ing, _isNew: ing.name === prefillLower });
  });

  if (rowsToRender.length === 0) {
    rowsToRender.push({ name: '', bulk_qty: '', bulk_cost: '', _isNew: true });
  }

  tbody.innerHTML = rowsToRender.map(r => buildStockRowHtml(r, Boolean(r._isNew))).join('');
  modalInitialState = getModalCurrentStateString();
  updateSsotAddButtonState();
  document.getElementById('ingredientStockModal').style.display = 'flex';

  if (prefillLower) {
    const firstQtyInput = tbody.querySelector('tr .modal-bulk-qty');
    setTimeout(() => firstQtyInput?.focus(), 40);
  }
}

function closeIngredientStockModal() {
  if (isSavingStock) return;
  if (getModalCurrentStateString() !== modalInitialState && !confirm('Discard unsaved stock edits?')) return;

  pendingSsotTargets.forEach(target => {
    if (target?.inputElement && !ingredientDatabase.some(i => i.name === target.ingredientName)) {
      target.inputElement.value = '';
    }
  });
  pendingSsotTargets = [];

  const modal = document.getElementById('ingredientStockModal');
  if (modal) modal.style.display = 'none';
}

function syncCardsWithUpdatedStock(changedIngredientMap) {
  if (!changedIngredientMap || changedIngredientMap.size === 0) return;

  document.querySelectorAll('.cgs-cost-card').forEach(card => {
    let cardTouched = false;
    card.querySelectorAll('.ingredient-tbody tr').forEach(row => {
      const ingName = (row.querySelector('.ing-name-input')?.value || '').trim().toLowerCase();
      if (ingName && changedIngredientMap.has(ingName)) {
        const rate = changedIngredientMap.get(ingName);
        const bqInput = row.querySelector('.ing-bulk-qty');
        const bcInput = row.querySelector('.ing-bulk-cost');
        if (bqInput) bqInput.value = rate.bulk_qty;
        if (bcInput) bcInput.value = rate.bulk_cost;
        cardTouched = true;
      }
    });

    if (cardTouched) {
      updateCardVisuals(card);
      const itemId = card.getAttribute('data-item-id');
      const loadedMatch = allLoadedItems.find(i => i.id === itemId);
      if (loadedMatch && typeof supabaseClient !== 'undefined') {
        const pricing = computeCardPricing(card);
        loadedMatch.total_cost = pricing.totalRecipeCost;
        loadedMatch.base_price = pricing.basePrice;
        loadedMatch.display_price = pricing.finalPrice;
      }
    }
  });
}

async function saveIngredientStockChanges() {
  if (!canViewCostPricing || isSavingStock) return;

  const newIngredientDatabase = [];
  const changedIngredientMap = new Map();

  document.querySelectorAll('#ingredientStockTableBody tr').forEach(row => {
    const newName = (row.querySelector('.modal-ing-name')?.value || '').trim().toLowerCase();
    const bulk_qty = parseFloat(row.querySelector('.modal-bulk-qty')?.value) || 0;
    const bulk_cost = parseFloat(row.querySelector('.modal-bulk-cost')?.value) || 0;

    if (newName) {
      newIngredientDatabase.push({ name: newName, bulk_qty, bulk_cost });
      const prev = ingredientDatabase.find(i => String(i.name || '').trim().toLowerCase() === newName);
      if (
        !prev ||
        Number(prev.bulk_qty) !== bulk_qty ||
        Number(prev.bulk_cost) !== bulk_cost ||
        (bulk_qty > 0 && bulk_cost > 0)
      ) {
        if (bulk_qty > 0 && bulk_cost > 0) {
          changedIngredientMap.set(newName, { name: newName, bulk_qty, bulk_cost });
        }
      }
    }
  });

  setStockModalSavingState(true, 'Syncing ingredients with database...');

  try {
    if (typeof supabaseClient !== 'undefined') {
      const { data: dbIngredients, error: loadIngError } = await supabaseClient
        .from('ingredients')
        .select('id, name');
      if (loadIngError) throw loadIngError;

      const dbByLowerName = new Map();
      (dbIngredients || []).forEach(dbRow => {
        const key = String(dbRow.name || '').trim().toLowerCase();
        if (key && !dbByLowerName.has(key)) {
          dbByLowerName.set(key, dbRow);
        }
      });

      const currentNames = new Set(newIngredientDatabase.map(i => i.name));
      const removedIds = (dbIngredients || [])
        .filter(dbRow => !currentNames.has(String(dbRow.name || '').trim().toLowerCase()))
        .map(dbRow => dbRow.id)
        .filter(Boolean);

      if (removedIds.length > 0) {
        const { error: delError } = await supabaseClient
          .from('ingredients')
          .delete()
          .in('id', removedIds);
        if (delError) throw delError;
      }

      if (newIngredientDatabase.length > 0) {
        const nowIso = new Date().toISOString();
        const existingRowsToSave = [];
        const newRowsToInsert = [];

        newIngredientDatabase.forEach(ing => {
          const matchedDb = dbByLowerName.get(ing.name);
          if (matchedDb?.id) {
            existingRowsToSave.push({
              id: matchedDb.id,
              name: matchedDb.name,
              bulk_qty: ing.bulk_qty,
              bulk_cost: ing.bulk_cost,
              updated_at: nowIso
            });
          } else {
            newRowsToInsert.push({
              name: ing.name,
              bulk_qty: ing.bulk_qty,
              bulk_cost: ing.bulk_cost,
              updated_at: nowIso
            });
          }
        });

        if (existingRowsToSave.length > 0) {
          const { error: updateError } = await supabaseClient
            .from('ingredients')
            .upsert(existingRowsToSave, { onConflict: 'id' });
          if (updateError) throw updateError;
        }

        if (newRowsToInsert.length > 0) {
          const { error: insertError } = await supabaseClient
            .from('ingredients')
            .insert(newRowsToInsert);
          if (insertError) throw insertError;
        }
      }

      if (changedIngredientMap.size > 0) {
        setStockModalSavingState(true, 'Updating affected menu recipes...');
        applyCascadeIngredientUpdatesToLoadedItems(null, changedIngredientMap);
        const affectedNames = new Set(changedIngredientMap.keys());
        const affectedItems = allLoadedItems.filter(item => {
          let list = item?.ingredients_json;
          if (typeof list === 'string') {
            try { list = JSON.parse(list); } catch (_) { list = []; }
          }
          return Array.isArray(list) && list.some(ing => affectedNames.has(String(ing?.name || '').trim().toLowerCase()));
        });
        if (affectedItems.length > 0) {
          await persistAffectedItemsToSupabase(affectedItems);
        }
      }
    }

    ingredientDatabase = newIngredientDatabase;
    writeLocalStockMap(ingredientDatabase);
    syncCardsWithUpdatedStock(changedIngredientMap);

    if (pendingSsotTargets.length > 0) {
      pendingSsotTargets.forEach(target => {
        const { ingredientName, inputElement, row } = target;
        const savedIng = ingredientDatabase.find(
          i => String(i.name || '').trim().toLowerCase() === String(ingredientName || '').trim().toLowerCase()
        );
        if (savedIng && row) {
          applySsotIngredientToRow(row, savedIng);
          if (inputElement) markUnsaved(inputElement);
        }
      });
      calculateAll();
      pendingSsotTargets = [];
    }

    modalInitialState = getModalCurrentStateString();
    setStockModalSavingState(false, '');
    const modal = document.getElementById('ingredientStockModal');
    if (modal) modal.style.display = 'none';
    alert('Ingredients & SSOT stock updated in database successfully!');
  } catch (err) {
    console.error('Error saving ingredient stock:', err);
    setStockModalSavingState(false, 'Error saving stock');
    alert('Failed to save ingredient stock: ' + (err?.message || err));
  }
}

function injectManageStockButton() {
  if (!canViewCostPricing) return;
  const searchBar = document.getElementById('menuSearch');
  if (searchBar && !document.getElementById('manageStockBtn')) {
    const btn = document.createElement('button');
    btn.id = 'manageStockBtn';
    btn.innerHTML = '📦 Manage Stock';
    btn.onclick = () => openIngredientStockModal();
    searchBar.parentNode.appendChild(btn);
  }
}

async function loadMenuFromSupabase(focusItemId = null, focusRecipeName = '') {
  if (typeof supabaseClient === 'undefined') {
    calculateAll();
    return;
  }

  const { data: catsRows } = await supabaseClient
    .from('categories')
    .select('id, sub_category_name, super_category, sort_order')
    .order('sort_order', { ascending: true });
  if (Array.isArray(catsRows)) availableCategories = catsRows;

  const selectColumns = canViewCostPricing
    ? `
      id, name, description, qty, base_price, custom_margin, display_price,
      used_qty, bulk_qty, bulk_cost, ingredients_json, prep_method, image_url,
      total_cost, category_id, sort_order,
      categories ( sub_category_name, super_category, sort_order )
    `
    : `
      id, name, description, qty, used_qty, ingredients_json, prep_method,
      image_url, category_id, sort_order,
      categories ( sub_category_name, super_category, sort_order )
    `;

  const { data: items, error } = await supabaseClient
    .from('items')
    .select(selectColumns)
    .order('sort_order', { foreignTable: 'categories', ascending: true })
    .order('sort_order', { ascending: true });

  if (error || !items) return;

  allLoadedItems = items.slice();
  await loadIngredientsMaster(allLoadedItems);
  initIngredientStockModal();
  injectManageStockButton();

  if (items.length === 0) return;

  const container = document.getElementById('recipeContainer');
  container.innerHTML = '';

  const CATEGORY_SEQUENCE = [
    'ICED COFFEE', 'FRAPPES', 'SHAKES', 'CAD THICK CHOCOLATES',
    'SOOTHING SIPS', 'BREADS & BUTTERS', 'REFRESHERS', 'SHOTS',
    'SIGNATURE MELTS', 'TIMELESS COMFORT', 'ARTISAN PASTA',
    'CRISP CUT FRIES', 'GOLDEN KERNELS', 'BOTANICAL SALADS',
    "CHEF'S SPECIAL", 'DESSERTS'
  ];

  const getSubCatName = catData => {
    if (!catData) return '';
    return (Array.isArray(catData) ? catData[0]?.sub_category_name : catData.sub_category_name || '').trim().toUpperCase();
  };

  items.sort((a, b) => {
    const subA = getSubCatName(a.categories);
    const subB = getSubCatName(b.categories);
    const idxA = CATEGORY_SEQUENCE.indexOf(subA);
    const idxB = CATEGORY_SEQUENCE.indexOf(subB);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return subA.localeCompare(subB);
  });

  items.forEach(item => {
    const catObj = Array.isArray(item.categories) ? item.categories[0] : item.categories;
    const categoryName = catObj?.sub_category_name || catObj?.super_category || 'General';

    const rawMarginVal = (canViewCostPricing && item.custom_margin !== null && item.custom_margin !== undefined && item.custom_margin !== '')
      ? Number(item.custom_margin)
      : null;
    const displayMargin = (rawMarginVal !== null && !isNaN(rawMarginVal) && rawMarginVal > 0) ? rawMarginVal : '';

    const totalCost = (canViewCostPricing && item.total_cost !== null && item.total_cost !== undefined)
      ? Number(item.total_cost)
      : 0;

    let ingredientsList = item.ingredients_json;
    if (typeof ingredientsList === 'string') {
      try { ingredientsList = JSON.parse(ingredientsList); } catch (_) { ingredientsList = []; }
    }

    const ingredientsRowsHtml = Array.isArray(ingredientsList)
      ? ingredientsList.map(ing => buildIngredientRowHtml({
          ...ing,
          bulk_qty: canViewCostPricing ? (ing.bulk_qty ?? '') : 0,
          bulk_cost: canViewCostPricing ? (ing.bulk_cost ?? '') : 0
        }, 'disabled')).join('')
      : '';

    const prepMethod = (item.prep_method && typeof item.prep_method === 'object') ? item.prep_method : {};

    const card = document.createElement('div');
    card.className = 'cgs-cost-card';
    card.setAttribute('data-recipe-name', item.name || '');
    card.setAttribute('data-category', categoryName);
    card.setAttribute('data-item-id', item.id || '');
    if (item.category_id) card.setAttribute('data-category-id', item.category_id);

    const costHeadersHtml = canViewCostPricing ? `
      <th class="cost-only" style="width: 17%;">Bulk Qty (gm/ml/pc)</th>
      <th class="cost-only" style="width: 13%;">Bulk Cost (₹)</th>
      <th class="cost-only" style="width: 10%;">Total Cost (₹)</th>
    ` : '';

    const costFinancialBlocksHtml = canViewCostPricing ? `
      <div class="cgs-fin-block base-price-block cost-only">
        <div class="cgs-fin-label">Base Price<span class="cgs-price-tick base-price-tick inactive">✓</span></div>
        <div class="cgs-fin-value">
          <span class="auto-round-price">₹ 0</span>
          <span style="font-size:0.75rem; color:var(--cgs-text-muted); font-weight:normal;" class="auto-raw-price"></span>
        </div>
      </div>
      <div class="cgs-fin-block cost-only">
        <div class="cgs-fin-label">Custom Margin</div>
        <div class="cgs-fin-value">
          <div class="cgs-input-group">
            <input type="number" class="custom-margin-input" value="${displayMargin}" min="1" max="99" step="1" placeholder="--" disabled oninput="handleCustomMarginInput(this)">
            <span>%</span>
          </div>
        </div>
      </div>
      <div class="cgs-fin-block custom-price-block cost-only">
        <div class="cgs-fin-label">Custom Price<span class="cgs-price-tick custom-price-tick inactive">✓</span></div>
        <div class="cgs-fin-value"><span class="cgs-derived-price derived-custom-price">—</span></div>
      </div>
      <div class="cgs-fin-block cost-only">
        <div class="cgs-fin-label">Total Recipe Cost</div>
        <div class="cgs-fin-value total-recipe-cost">${totalCost > 0 ? '₹ ' + totalCost.toFixed(2) : '₹ 0.00'}</div>
      </div>
    ` : '';

    card.innerHTML = `
      <div class="cgs-card-header">
        <div class="cgs-recipe-meta">
          <span class="cgs-recipe-title">${escapeHtml(toCamelCase(item.name || ''))}</span>
          <span class="cgs-recipe-category">${escapeHtml(categoryName)}</span>
          <span class="unsaved-indicator">● Unsaved Changes</span>
        </div>
        <div class="cgs-card-actions">
          <button class="cgs-action-btn" title="Print Kitchen Reference" onclick="printRecipeCard(this)">🖨️</button>
          <button class="cgs-action-btn" title="Duplicate Recipe" onclick="duplicateRecipe(this)">📋</button>
          <button class="cgs-action-btn edit-recipe-btn" title="Edit Recipe" onclick="toggleEditRecipe(this)">✏️</button>
          <button class="cgs-action-btn cancel-recipe-btn" title="Cancel Editing" style="display:none;" onclick="cancelEditRecipe(this)">❌</button>
          <button class="cgs-action-btn" title="Delete Recipe" onclick="deleteRecipe(this)">🗑️</button>
        </div>
      </div>

      <div class="cgs-top-summary-grid">
        <div class="cgs-photo-section">
          <div class="cgs-photo-thumb" onclick="openPhotoModal(this)" title="Click to view full image">
            ${item.image_url ? `<img src="${escapeHtml(item.image_url)}" style="width:100%; height:100%; object-fit:cover;">` : '<span>No Image</span>'}
          </div>
          <input type="file" class="cgs-photo-input" accept="image/*" onchange="handlePhotoUpload(this)">
          <label class="cgs-photo-upload-label" style="display:none;" onclick="this.previousElementSibling.click()">Upload Photo</label>
        </div>

        <div class="cgs-financial-strip">
          <div class="cgs-fin-block">
            <div class="cgs-fin-label">Serving Size (Yield)</div>
            <div class="cgs-fin-value">
              <input type="text" class="cgs-table-input recipe-serving-size-input" value="${escapeHtml(item.qty || '')}" placeholder="500 ML" disabled oninput="markUnsaved(this)" style="width:100%; text-align:center;">
            </div>
          </div>
          ${costFinancialBlocksHtml}
        </div>
      </div>

      <div class="cgs-table-wrapper">
        <table class="cgs-ingredient-table">
          <thead>
            <tr>
              <th style="width: 4%;" title="Drag to reorder"></th>
              <th style="width: ${canViewCostPricing ? '33%' : '71%'};">Ingredient</th>
              <th style="width: ${canViewCostPricing ? '18%' : '20%'};">Used Qty (gm/ml/pc)</th>
              ${costHeadersHtml}
              <th style="width: 5%;"></th>
            </tr>
          </thead>
          <tbody class="ingredient-tbody">${ingredientsRowsHtml}</tbody>
        </table>
      </div>

      <div class="cgs-add-ing-row">
        <button class="cgs-btn-primary add-ing-btn" disabled onclick="addIngredientRow(this)">+ Add Ingredient</button>
        <span class="cgs-sync-status"></span>
      </div>

      <section class="cgs-prep-sheet" aria-label="Preparation and plating method">
        <div class="cgs-prep-header">
          <h4>Prep &amp; Plating Method</h4>
          <div class="cgs-prep-controls">
            <label class="cgs-print-toggle cost-only">
              <input type="checkbox" class="hide-costs-print-chk" checked />
              <span>Hide costs on print</span>
            </label>
            <button type="button" class="cgs-action-btn" onclick="printRecipeCard(this)">🖨 Print Sheet</button>
          </div>
        </div>
        <div class="cgs-prep-grid">
          ${buildPrepStageHtml({ stepNum: 1, label: '1. Raw Prep & Base', value: prepMethod.prep || prepMethod.prep_text || '', placeholder: 'Measure raw ingredients, prep syrups/garnishes...', stepClass: 'prep-step-1', imageUrl: prepMethod.prep_image || '', isEditing: false })}
          ${buildPrepStageHtml({ stepNum: 2, label: '2. Make / Grill / Blend', value: prepMethod.make || prepMethod.make_text || '', placeholder: 'Mixing, grilling, or blending instructions...', stepClass: 'prep-step-2', imageUrl: prepMethod.make_image || '', isEditing: false })}
          ${buildPrepStageHtml({ stepNum: 3, label: '3. Plating & Table Presentation', value: prepMethod.plating || prepMethod.plating_text || '', placeholder: 'Glass/plate selection, garnish, and table serve...', stepClass: 'prep-step-3', imageUrl: prepMethod.plating_image || '', isEditing: false })}
        </div>
      </section>
    `;

    container.appendChild(card);
    updateCardVisuals(card);
  });

  refreshWysiwygEditors(container);
  calculateAll();
  updateGlobalUnsavedState();

  if (focusItemId || focusRecipeName) {
    highlightAndFocusRecipeCard(focusItemId, focusRecipeName);
  }
}

function getDuplicateModalSnapshot(card) {
  if (!card) return '';
  const nameVal = (card.querySelector('.modal-recipe-name-input')?.value || '').trim();
  const servingVal = (card.querySelector('.recipe-serving-size-input')?.value || '').trim();
  const customMarginVal = (card.querySelector('.custom-margin-input')?.value || '').trim();
  const editors = Array.from(card.querySelectorAll('.cgs-wysiwyg-editor')).map(el => el.innerHTML);
  const ingRows = Array.from(card.querySelectorAll('.ingredient-tbody tr')).map(row => ({
    name: (row.querySelector('.ing-name-input')?.value || '').trim(),
    qty: (row.querySelector('.ing-serving-qty')?.value || '').trim()
  }));
  return JSON.stringify({ nameVal, servingVal, customMarginVal, editors, ingRows });
}

async function duplicateRecipe(btn) {
  const sourceCard = btn.closest('.cgs-cost-card');
  if (!sourceCard) return;

  isRecipeSavedInModal = false;
  const currentName = sourceCard.getAttribute('data-recipe-name') || sourceCard.querySelector('.cgs-recipe-title').textContent.trim();
  originalCopiedName = `${currentName} (COPY)`.toUpperCase();

  const newCard = sourceCard.cloneNode(true);
  newCard.setAttribute('data-item-id', `temp_${Date.now()}`);
  newCard.style.width = '100%';
  newCard.style.maxWidth = '100%';

  newCard.querySelectorAll('.cgs-action-btn').forEach(b => {
    const title = b.getAttribute('title') || '';
    if (title.includes('Duplicate') || title.includes('Delete') || title.includes('Print')) b.remove();
  });

  const titleContainer = newCard.querySelector('.cgs-recipe-title');
  if (titleContainer) {
    titleContainer.innerHTML = `<input type="text" class="modal-recipe-name-input" value="${escapeHtml(originalCopiedName)}" placeholder="ENTER RECIPE NAME..." style="background: #1f1917; border: 1px solid #ff8a80; color: #fff; padding: 6px 10px; border-radius: 4px; font-size: 1rem; width: 100%; outline: none; text-transform: uppercase;" oninput="validateModalRecipeName(this)" onblur="validateModalRecipeName(this)">`;
  }
  newCard.setAttribute('data-recipe-name', originalCopiedName);
  newCard.querySelectorAll('.row-del-btn').forEach(b => b.remove());

  const editBtn = newCard.querySelector('.edit-recipe-btn');
  const cancelBtn = newCard.querySelector('.cancel-recipe-btn');
  const uploadLabel = newCard.querySelector('.cgs-photo-upload-label');
  if (editBtn) editBtn.style.display = 'none';
  if (cancelBtn) cancelBtn.style.display = 'none';
  if (uploadLabel) uploadLabel.style.display = 'block';

  newCard.querySelectorAll('input:not(#menuSearch):not(#baseMarginInput):not(.hide-costs-print-chk):not(.cgs-ssot-locked)').forEach(input => {
    input.disabled = false;
  });
  newCard.querySelectorAll('.cgs-ssot-locked').forEach(input => {
    input.disabled = true;
    input.title = 'Managed via 📦 Manage Ingredients & Bulk Stock (SSOT)';
  });
  newCard.querySelectorAll('.prep-fmt-btn, .prep-photo-btn, .prep-photo-clear-btn').forEach(b => { b.disabled = false; });
  newCard.querySelectorAll('.cgs-wysiwyg-editor').forEach(editor => {
    editor.setAttribute('contenteditable', 'true');
  });

  const initialDupSnap = getDuplicateModalSnapshot(newCard);

  newCard.addEventListener('input', () => {
    updateCardVisuals(newCard);
    const nameInp = newCard.querySelector('.modal-recipe-name-input');
    if (nameInp) validateModalRecipeName(nameInp, initialDupSnap);
  });

  const modalBody = document.getElementById('recipeModalBody');
  modalBody.innerHTML = '';
  modalBody.appendChild(newCard);

  refreshWysiwygEditors(newCard);
  updateCardVisuals(newCard);
  document.getElementById('recipeModal').style.display = 'flex';

  if (typeof window.initDuplicateRecipeDirtyGuard === 'function') {
    window.initDuplicateRecipeDirtyGuard(() => {
      const currentSnap = getDuplicateModalSnapshot(newCard);
      const nameInp = newCard.querySelector('.modal-recipe-name-input');
      const isValid = nameInp ? validateModalRecipeName(nameInp, initialDupSnap) : false;
      return currentSnap !== initialDupSnap && isValid ? currentSnap : { __unchangedOrInvalid: true, currentSnap };
    });
  }

  validateModalRecipeName(newCard.querySelector('.modal-recipe-name-input'), initialDupSnap);
}

async function deleteRecipe(btn) {
  const card = btn.closest('.cgs-cost-card');
  if (!card) return;

  const itemId = card.getAttribute('data-item-id');
  if (!itemId || itemId.startsWith('temp_')) {
    card.remove();
    updateGlobalUnsavedState();
    return;
  }

  if (!confirm('Permanently delete this recipe from the database?')) return;

  const { error } = await supabaseClient.from('items').delete().eq('id', itemId);
  if (error) {
    alert('Failed to delete item: ' + error.message);
    return;
  }

  card.remove();
  alert('Recipe deleted successfully!');
  loadMenuFromSupabase();
}

function confirmCloseRecipeModal() {
  hideFloatingDropdown();
  document.getElementById('recipeModal').style.display = 'none';
  document.getElementById('recipeModalBody').innerHTML = '';
}

function validateModalRecipeName(input, initialDupSnap = null) {
  if (!input) return false;
  const newName = input.value.toUpperCase();
  if (input.value !== newName) input.value = newName;

  const card = input.closest('.cgs-cost-card');
  const saveBtn = document.getElementById('modalSaveBtn');

  let hasError = false;
  let errorMessage = '';
  const isDirty = initialDupSnap === null || (card && getDuplicateModalSnapshot(card) !== initialDupSnap);

  if (!newName.trim()) {
    hasError = true;
    errorMessage = 'Recipe name cannot be empty.';
  } else if (!isDirty) {
    hasError = true;
    errorMessage = 'Make an edit to the duplicated recipe before saving.';
  } else {
    document.querySelectorAll('#recipeModalBody .ingredient-tbody tr').forEach(row => {
      const vals = [
        row.querySelector('.ing-name-input')?.value.trim(),
        row.querySelector('.ing-serving-qty')?.value.trim(),
        row.querySelector('.ing-bulk-qty')?.value.trim(),
        row.querySelector('.ing-bulk-cost')?.value.trim()
      ].filter(v => v !== undefined);
      if (vals.some(Boolean) && !vals.every(Boolean)) {
        hasError = true;
        errorMessage = 'Complete all ingredient fields before saving.';
      }
    });

    if (!hasError) {
      document.querySelectorAll('#recipeContainer .cgs-cost-card').forEach(c => {
        const cName = (c.querySelector('.cgs-recipe-title')?.textContent || c.getAttribute('data-recipe-name') || '').trim().toUpperCase();
        if (cName === newName) {
          hasError = true;
          errorMessage = 'An item with this exact name already exists!';
        }
      });
    }
  }

  input.style.borderColor = hasError ? '#ff8a80' : '#8fd18a';
  input.style.background = hasError ? 'rgba(255, 107, 107, 0.1)' : 'transparent';

  if (saveBtn) {
    saveBtn.disabled = hasError;
    saveBtn.style.cursor = hasError ? 'not-allowed' : 'pointer';
    saveBtn.style.opacity = hasError ? '0.4' : '1';
    saveBtn.title = errorMessage || 'Click to save new recipe';
  }

  return !hasError;
}

async function saveDuplicatedRecipeFromModal() {
  const card = document.querySelector('#recipeModalBody .cgs-cost-card');
  if (!card) return;

  const recipeName = (card.querySelector('.modal-recipe-name-input')?.value || '').trim().toUpperCase();
  if (!recipeName) {
    alert('Please provide a valid unique name.');
    return;
  }

  let categoryId = card.getAttribute('data-category-id');
  if ((!categoryId || categoryId.length < 15) && typeof supabaseClient !== 'undefined') {
    const baseName = originalCopiedName.replace(' (COPY)', '').trim();
    const { data: origItem } = await supabaseClient.from('items').select('category_id').ilike('name', baseName).maybeSingle();
    if (origItem?.category_id) categoryId = origItem.category_id;
  }

  const payload = collectRecipePayload(card, recipeName);
  payload.is_hidden = false;
  if (categoryId && categoryId.length > 15) payload.category_id = categoryId;

  const { data: insertedRows, error } = await supabaseClient.from('items').insert([payload]).select();
  if (error) {
    alert('Failed to save duplicated recipe: ' + error.message);
    return;
  }

  const createdId = insertedRows?.[0]?.id || null;
  isRecipeSavedInModal = true;
  hideFloatingDropdown();
  document.getElementById('recipeModal').style.display = 'none';
  document.getElementById('recipeModalBody').innerHTML = '';
  await loadMenuFromSupabase(createdId, recipeName);
  alert('New recipe created and saved successfully!');
}

async function waitForAuthenticatedSession(maxWaitMs = 2500) {
  const client = window.supabaseClient || (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
  if (!client?.auth) return null;

  const { data: initialData } = await client.auth.getSession();
  if (initialData?.session?.user) return initialData.session.user;

  return await new Promise(resolve => {
    let settled = false;
    const timer = setTimeout(async () => {
      if (settled) return;
      settled = true;
      const { data: fallback } = await client.auth.getSession();
      resolve(fallback?.session?.user || null);
    }, maxWaitMs);

    const { data: listener } = client.auth.onAuthStateChange((_event, session) => {
      if (settled) return;
      if (session?.user) {
        settled = true;
        clearTimeout(timer);
        listener?.subscription?.unsubscribe();
        resolve(session.user);
      }
    });
  });
}

async function initMenuCostPricePage() {
  const client = window.supabaseClient || (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
  if (!client?.auth) {
    document.body.classList.remove('admin-auth-pending');
    return;
  }

  const user = await waitForAuthenticatedSession();
  if (!user) {
    if (typeof requireLogin === 'function') await requireLogin();
    else window.location.replace('/authorization/login.html');
    return;
  }

  let profile = null;
  if (typeof window.loadCurrentStaffProfile === 'function') {
    profile = await window.loadCurrentStaffProfile(true).catch(() => null);
  }

  const roleLower = String(profile?.role || '').toLowerCase();
  const hasPerm = typeof window.hasPermission === 'function' ? window.hasPermission('menu_cost_access', profile) : false;
  if (!(profile && (roleLower === 'superuser' || hasPerm))) {
    window.location.replace('/authorization/login.html');
    return;
  }

  canViewCostPricing = roleLower === 'superuser' || (typeof window.hasPermission === 'function'
    ? window.hasPermission('view_cost_pricing', profile)
    : false);

  document.body.classList.toggle('hide-cost-pricing', !canViewCostPricing);
  document.body.classList.remove('admin-auth-pending');

  const navUsersBtn = document.getElementById('navUsersBtn');
  if (navUsersBtn && (roleLower === 'superuser' || (typeof window.hasPermission === 'function' && window.hasPermission('manage_users', profile)))) {
    navUsersBtn.style.display = 'inline-flex';
  }

  if (canViewCostPricing) await loadBaseMarginFromSupabase();
  await loadMenuFromSupabase();
}

document.addEventListener('DOMContentLoaded', initMenuCostPricePage);