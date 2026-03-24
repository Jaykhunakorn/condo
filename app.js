// app.js — Vue Logic, Filters, Map, AI Search, Admin Panel

const { createApp, ref, computed, watch, nextTick } = Vue;

const CORE_LABELS = ["ชื่อโครงการ","โซน","ดีเวลลอปเปอร์","ประเภท","ยูนิต","ราคา/ตร.ม.","ห้อง","ปีเปิดตัว","ปีแล้วเสร็จ","Rental Yield"];
const SK = 'pattaya_v3', CK = 'pattaya_cols_v1';

function loadData() {
  try {
    const d = localStorage.getItem(SK);
    return d ? JSON.parse(d) : JSON.parse(JSON.stringify(CONDOS));
  } catch { return JSON.parse(JSON.stringify(CONDOS)); }
}
function loadCols() {
  try { const d = localStorage.getItem(CK); return d ? JSON.parse(d) : []; }
  catch { return []; }
}

createApp({
  setup() {
    const tab = ref('table');
    const condos = ref(loadData());
    const customColumns = ref(loadCols());

    // Filters
    const fSearch = ref(''), fZone = ref(''), fPriceMin = ref(''), fPriceMax = ref('');
    const fType = ref(''), fYearFrom = ref(''), fYearTo = ref(''), fYield = ref(''), fStatus = ref('');

    const sortKey = ref('id'), sortAsc = ref(true), highlightedId = ref(null);
    const editingId = ref(null), showModal = ref(false), newColLabel = ref(''), colError = ref('');
    const toast = ref(''), toastVisible = ref(false); let toastTimer = null;
    const aiQuery = ref(''), aiResults = ref([]), aiLoading = ref(false), aiError = ref(''), aiSearched = ref(false);
    let leafletMap = null, leafletMarkers = {};

    const emptyForm = () => ({ name:'',name_th:'',zone:'',location:'',developer:'',type:'',total_units:0,price_min:0,price_max:0,min_room:0,max_room:0,year_launch:2024,year_completion:2026,rental_yield:'',lat:12.925,lng:100.882 });
    const form = ref(emptyForm());

    const saveStorage = () => localStorage.setItem(SK, JSON.stringify(condos.value));
    const saveCols = () => localStorage.setItem(CK, JSON.stringify(customColumns.value));

    function showToast(msg) {
      toast.value = msg; toastVisible.value = true;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { toastVisible.value = false; setTimeout(() => toast.value = '', 500); }, 2500);
    }

    const allZones = computed(() => [...new Set(condos.value.map(c => c.zone))].sort());
    const allTypes = computed(() => [...new Set(condos.value.map(c => c.type).filter(Boolean))].sort());

    const filteredCondos = computed(() => condos.value.filter(c => {
      if (fZone.value && c.zone !== fZone.value) return false;
      if (fType.value && c.type !== fType.value) return false;
      const pmin = fPriceMin.value ? +fPriceMin.value : 0, pmax = fPriceMax.value ? +fPriceMax.value : Infinity;
      if (c.price_max < pmin || c.price_min > pmax) return false;
      if (fYearFrom.value && c.year_completion < +fYearFrom.value) return false;
      if (fYearTo.value && c.year_completion > +fYearTo.value) return false;
      if (fYield.value) {
        const y = parseFloat((c.rental_yield || '').replace(/[^0-9.]/g, ''));
        if (+fYield.value > 0 && y < +fYield.value) return false;
      }
      if (fStatus.value === 'done' && c.year_completion > 2025) return false;
      if (fStatus.value === 'build' && c.year_completion <= 2025) return false;
      if (fSearch.value) {
        const q = fSearch.value.toLowerCase();
        if (!c.name.toLowerCase().includes(q) && !(c.name_th||'').includes(q) &&
            !c.developer.toLowerCase().includes(q) && !c.zone.toLowerCase().includes(q) &&
            !(c.type||'').toLowerCase().includes(q)) return false;
      }
      return true;
    }));

    const sortedCondos = computed(() => {
      const arr = [...filteredCondos.value];
      arr.sort((a, b) => {
        const av = a[sortKey.value], bv = b[sortKey.value];
        if (typeof av === 'string') return sortAsc.value ? av.localeCompare(bv) : bv.localeCompare(av);
        return sortAsc.value ? (av||0)-(bv||0) : (bv||0)-(av||0);
      });
      return arr;
    });

    const sort = key => { if (sortKey.value === key) sortAsc.value = !sortAsc.value; else { sortKey.value = key; sortAsc.value = true; } };
    const sortDir = key => sortKey.value === key ? (sortAsc.value ? ' ↑' : ' ↓') : ' ↕';
    const resetFilters = () => { fSearch.value=''; fZone.value=''; fPriceMin.value=''; fPriceMax.value=''; fType.value=''; fYearFrom.value=''; fYearTo.value=''; fYield.value=''; fStatus.value=''; };
    const priceColor = p => { for (const t of PRICE_TIERS) if (p >= t.min && p <= t.max) return t.color; return '#5A7272'; };
    const zoneBadgeStyle = z => { const zc = ZONE_BADGE[z]; return zc ? { background: zc.bg, color: zc.color, border: `1px solid ${zc.color}44` } : { background: '#E8F0F0', color: '#3A5A5A', border: '1px solid #A0BCBC' }; };

    function openEdit(c) { editingId.value = c.id; form.value = { ...emptyForm(), ...c }; showModal.value = true; }
    function cancelEdit() { editingId.value = null; form.value = emptyForm(); showModal.value = false; }

    function saveProject() {
      if (!form.value.name.trim()) { alert('กรุณากรอกชื่อโครงการ'); return; }
      if (editingId.value) {
        const i = condos.value.findIndex(c => c.id === editingId.value);
        if (i >= 0) condos.value[i] = { ...form.value, id: editingId.value };
        showToast('✅ แก้ไขสำเร็จ');
      } else {
        const id = condos.value.length ? Math.max(...condos.value.map(c => c.id)) + 1 : 1;
        condos.value.push({ ...form.value, id });
        showToast('✅ เพิ่มโครงการสำเร็จ');
      }
      saveStorage(); cancelEdit(); rebuildMapMarkers();
    }

    function deleteProject(id) {
      if (!confirm('ยืนยันลบโครงการ?')) return;
      condos.value = condos.value.filter(c => c.id !== id);
      saveStorage(); rebuildMapMarkers(); showToast('🗑 ลบแล้ว');
    }

    function addColumn() {
      colError.value = '';
      const label = newColLabel.value.trim();
      if (!label) { colError.value = 'กรุณากรอกชื่อ column'; return; }
      const key = 'cx_' + label.replace(/\s+/g,'_').replace(/[^a-zA-Z0-9_]/g,'').toLowerCase().slice(0,20);
      if (customColumns.value.some(c => c.key === key)) { colError.value = 'มี column นี้แล้ว'; return; }
      customColumns.value.push({ key, label });
      saveCols(); newColLabel.value = ''; showToast('✅ เพิ่ม column: ' + label);
    }

    function removeColumn(key) {
      if (!confirm('ลบ column นี้?')) return;
      customColumns.value = customColumns.value.filter(c => c.key !== key);
      condos.value.forEach(c => delete c[key]);
      saveCols(); saveStorage(); showToast('🗑 ลบ column แล้ว');
    }

    function exportJSON() {
      const b = new Blob([JSON.stringify({ condos: condos.value, customColumns: customColumns.value }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'pattaya_condos.json'; a.click();
    }

    function exportCSV() {
      const core = ['id','name','name_th','zone','location','developer','type','total_units','price_min','price_max','min_room','max_room','year_launch','year_completion','rental_yield','lat','lng'];
      const extra = customColumns.value.map(c => c.key);
      const keys = [...core, ...extra];
      const csv = [keys.join(','), ...condos.value.map(c => keys.map(k => `"${(c[k]??'').toString().replace(/"/g,'""')}"`).join(','))].join('\n');
      const b = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'pattaya_condos.csv'; a.click();
    }

    // Map
    function initMap() {
      if (leafletMap) return;
      leafletMap = L.map('map').setView([12.920, 100.882], 13);
      L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> © <a href="https://carto.com/">CARTO</a>',
        subdomains: 'abcd', maxZoom: 19
      }).addTo(leafletMap);
      addMapMarkers();
    }

    function addMapMarkers() {
      condos.value.forEach(c => {
        if (!c.lat || !c.lng) return;
        const m = L.circleMarker([c.lat, c.lng], { radius: 10, fillColor: priceColor(c.price_min), color: '#fff', weight: 2.5, opacity: 1, fillOpacity: 0.85 }).addTo(leafletMap);
        m.bindPopup(`<div>
          <div class="popup-title">${c.name}</div>
          <div class="popup-th">${c.name_th||''}</div>
          <div class="popup-row"><span class="label">โซน</span><span class="value">${c.zone}</span></div>
          <div class="popup-row"><span class="label">ดีเวลลอปเปอร์</span><span class="value" style="font-size:11px">${c.developer}</span></div>
          <div class="popup-row"><span class="label">ปี</span><span class="value">${c.year_launch}–${c.year_completion}</span></div>
          <div class="popup-row"><span class="label">ยูนิต</span><span class="value">${c.total_units.toLocaleString()}</span></div>
          <div class="popup-row"><span class="label">ห้อง</span><span class="value">${c.min_room}–${c.max_room} ตร.ม.</span></div>
          <div class="popup-price">฿${c.price_min.toLocaleString()}–${c.price_max.toLocaleString()}/ตร.ม.</div>
          <div class="popup-yield">📈 Yield ${c.rental_yield}</div>
        </div>`, { maxWidth: 270 });
        m.on('mouseover', function() { this.openPopup(); });
        m.on('click', function() { highlightedId.value = c.id; });
        leafletMarkers[c.id] = m;
      });
    }

    function rebuildMapMarkers() {
      if (!leafletMap) return;
      Object.values(leafletMarkers).forEach(m => { if (leafletMap.hasLayer(m)) leafletMap.removeLayer(m); });
      leafletMarkers = {}; addMapMarkers();
    }

    async function switchToMap() { tab.value = 'map'; await nextTick(); initMap(); }

    function focusMapMarker(c) {
      highlightedId.value = c.id;
      if (leafletMap && leafletMarkers[c.id]) { leafletMap.setView([c.lat, c.lng], 15, { animate: true }); leafletMarkers[c.id].openPopup(); }
    }

    watch(filteredCondos, () => {
      if (!leafletMap) return;
      condos.value.forEach(c => {
        const m = leafletMarkers[c.id]; if (!m) return;
        filteredCondos.value.some(fc => fc.id === c.id)
          ? (!leafletMap.hasLayer(m) && m.addTo(leafletMap))
          : (leafletMap.hasLayer(m) && leafletMap.removeLayer(m));
      });
    });

    // AI Search
    async function doAISearch() {
      if (!aiQuery.value.trim()) return;
      aiLoading.value = true; aiError.value = ''; aiResults.value = []; aiSearched.value = true;
      const list = condos.value.map((c, i) =>
        `${i}. ${c.name}|ไทย:${c.name_th}|โซน:${c.zone}|Dev:${c.developer}|ประเภท:${c.type}|ปี:${c.year_launch}–${c.year_completion}|ราคา:${c.price_min.toLocaleString()}-${c.price_max.toLocaleString()}|ห้อง:${c.min_room}–${c.max_room}ตร.ม.|ยูนิต:${c.total_units}|Yield:${c.rental_yield}`
      ).join('\n');
      try {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: 'claude-sonnet-4-20250514', max_tokens: 1000,
            system: 'คุณเป็นผู้เชี่ยวชาญอสังหาฯ พัทยา ตอบเป็น JSON เท่านั้น ห้ามมี text นอก JSON: {"results":[{"index":0,"reason":"เหตุผล"},...]} เรียงจากตรงสุด',
            messages: [{ role: 'user', content: `คำค้น: "${aiQuery.value}"\n\n${list}` }]
          })
        });
        if (!res.ok) { const e = await res.json(); throw new Error(e.error?.message || `Error ${res.status}`); }
        const data = await res.json();
        const parsed = JSON.parse(data.content.map(i => i.text || '').join('').replace(/```json|```/g, '').trim());
        aiResults.value = (parsed.results || []).filter(r => r.index >= 0 && r.index < condos.value.length).map(r => ({ ...condos.value[r.index], ai_reason: r.reason }));
      } catch(e) { aiError.value = `❌ ${e.message}`; }
      aiLoading.value = false;
    }

    const tryHint = t => aiQuery.value = t;

    return {
      tab, condos, customColumns, form, editingId, showModal, newColLabel, colError, toast, toastVisible,
      fSearch, fZone, fPriceMin, fPriceMax, fType, fYearFrom, fYearTo, fYield, fStatus,
      sortKey, sortAsc, highlightedId,
      aiQuery, aiResults, aiLoading, aiError, aiSearched,
      allZones, allTypes, coreColumnLabels: CORE_LABELS, priceTiers: PRICE_TIERS,
      filteredCondos, sortedCondos,
      sort, sortDir, resetFilters, priceColor, zoneBadgeStyle,
      openEdit, cancelEdit, saveProject, deleteProject,
      addColumn, removeColumn, exportJSON, exportCSV,
      switchToMap, focusMapMarker, doAISearch, tryHint,
    };
  }
}).mount('#app');
