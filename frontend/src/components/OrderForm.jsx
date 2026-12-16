import { useState, useRef, useEffect } from 'react';
import { X, Save, Camera, Edit3, Loader2, AlertCircle, CheckCircle2, Upload, Plus, Trash2 } from 'lucide-react';
import api from '../api/client';

function defaultDeadline() {
  const d = new Date();
  d.setDate(d.getDate() + 12);
  return d.toISOString().split('T')[0];
}

const EMPTY = {
  order_number: '', customer_name: '', customer_phone: '', salesman_name: '', salesman_email: '',
  order_date: new Date().toISOString().split('T')[0],
  delivery_deadline: defaultDeadline(),
  amount: '', advance: '', balance: '', status: 'pending',
};

// Convert YYYY-MM-DD → input value (already correct format for <input type="date">)
// Convert display DD/MM/YYYY → YYYY-MM-DD for saving
function toInputDate(str) {
  if (!str) return '';
  if (str.includes('-') && str.length === 10) return str; // already YYYY-MM-DD
  if (str.includes('/')) {
    const [d, m, y] = str.split('/');
    return y && m && d ? `${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}` : '';
  }
  return str;
}

export default function OrderForm({ order, onClose, onSaved }) {
  const [tab, setTab] = useState(order ? 'manual' : 'scan');
  const [form, setForm] = useState(order ? {
    order_number: order.order_number || '',
    customer_name: order.customer_name || '',
    customer_phone: order.customer_phone || '',
    salesman_name: order.salesman_name || '',
    salesman_email: order.salesman_email || '',
    order_date: order.order_date || EMPTY.order_date,
    delivery_deadline: order.delivery_deadline || '',
    amount: order.amount?.toString() || '',
    advance: order.advance != null ? order.advance.toString() : '',
    balance: order.balance != null ? order.balance.toString() : '',
    status: order.status || 'pending',
  } : { ...EMPTY });

  const [salesmen, setSalesmen] = useState([]);
  const [salesmanEmailMap, setSalesmanEmailMap] = useState({});

  useEffect(() => {
    Promise.all([
      api.get('/salesmen').catch(() => ({ data: [] })),
      api.get('/orders/salesman-emails').catch(() => ({ data: [] })),
    ]).then(([salesmenRes, emailsRes]) => {
      const list = salesmenRes.data || [];
      const map = {};
      (emailsRes.data || []).forEach(row => {
        if (row.salesman_name && row.salesman_email)
          map[row.salesman_name.toLowerCase()] = row.salesman_email;
      });
      setSalesmen(list);
      setSalesmanEmailMap(map);

      // Auto-fill email for existing orders being edited that have no email saved
      if (order && !order.salesman_email && order.salesman_name) {
        const key = order.salesman_name.toLowerCase();
        const found = list.find(s => s.name.toLowerCase() === key);
        const email = found?.email || map[key] || null;
        if (email) setForm(prev => ({ ...prev, salesman_email: email }));
      }
    });
  }, []);

  const lookupEmail = (name) => {
    const key = name.toLowerCase();
    const fromTable = salesmen.find(s => s.name.toLowerCase() === key);
    if (fromTable?.email) return fromTable.email;
    return salesmanEmailMap[key] || null;
  };

  const handleSalesmanNameChange = (e) => {
    const name = e.target.value;
    const email = lookupEmail(name);
    setForm(prev => ({
      ...prev,
      salesman_name: name,
      salesman_email: email !== null ? email : prev.salesman_email,
    }));
  };

  const [images, setImages] = useState([]); // [{file, preview}]
  const [lineItems, setLineItems] = useState([]); // extracted from photo
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [extracted, setExtracted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef();
  const cameraRef = useRef();

  const compressImage = (file) => new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const MAX = 1600;
      let { width, height } = img;
      if (width > MAX || height > MAX) {
        if (width > height) { height = Math.round(height * MAX / width); width = MAX; }
        else { width = Math.round(width * MAX / height); height = MAX; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      canvas.toBlob(blob => resolve(new File([blob], file.name, { type: 'image/jpeg' })), 'image/jpeg', 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); }; // fallback: use original
    img.src = url;
  });

  const addImages = async (newFiles) => {
    const valid = Array.from(newFiles).filter(f => f.type.startsWith('image/'));
    if (!valid.length) return;
    const compressed = await Promise.all(valid.map(compressImage));
    setImages(prev => {
      const combined = [...prev, ...compressed.map(f => ({ file: f, preview: URL.createObjectURL(f) }))];
      return combined.slice(0, 3);
    });
    setExtracted(false);
    setExtractError('');
  };

  const removeImage = (idx) => {
    setImages(prev => prev.filter((_, i) => i !== idx));
  };

  const handleDrop = (e) => {
    e.preventDefault();
    addImages(e.dataTransfer.files); // async, fire-and-forget is fine here
  };

  const handleExtract = async () => {
    if (!images.length) return;
    setExtracting(true);
    setExtractError('');
    setExtracted(false);
    try {
      const fd = new FormData();
      images.forEach(({ file }) => fd.append('images', file));

      // Fetch everything in parallel — fresh salesmen data avoids stale-closure issues
      const [res, salesmenRes, emailsRes] = await Promise.all([
        api.post('/orders/extract', fd, { headers: { 'Content-Type': 'multipart/form-data' } }),
        api.get('/salesmen').catch(() => ({ data: [] })),
        api.get('/orders/salesman-emails').catch(() => ({ data: [] })),
      ]);

      // Build a fresh email lookup from the just-fetched data
      const freshSalesmen = salesmenRes.data || [];
      const freshMap = {};
      (emailsRes.data || []).forEach(row => {
        if (row.salesman_name && row.salesman_email)
          freshMap[row.salesman_name.toLowerCase()] = row.salesman_email;
      });
      const freshLookup = (name) => {
        const key = name.toLowerCase();
        const found = freshSalesmen.find(s => s.name.toLowerCase() === key);
        return found?.email || freshMap[key] || null;
      };

      // Also update state so the manual-entry tab is up to date
      setSalesmen(freshSalesmen);
      setSalesmanEmailMap(freshMap);

      const d = res.data;
      const extractedName = d.salesman_name || '';
      const foundEmail = freshLookup(extractedName);

      setForm((prev) => ({
        ...prev,
        order_number:       d.order_number       || prev.order_number,
        customer_name:      d.customer_name      || prev.customer_name,
        customer_phone:     d.customer_phone     || prev.customer_phone,
        salesman_name:      extractedName        || prev.salesman_name,
        salesman_email:     foundEmail           || prev.salesman_email,
        order_date:         toInputDate(d.order_date)         || prev.order_date,
        delivery_deadline:  toInputDate(d.delivery_deadline)  || prev.delivery_deadline,
        amount:             d.amount != null ? String(d.amount) : prev.amount,
        advance:            d.advance != null ? String(d.advance) : prev.advance,
        balance:            d.balance != null ? String(d.balance) : prev.balance,
      }));

      if (Array.isArray(d.line_items) && d.line_items.length) setLineItems(d.line_items);
      setExtracted(true);
      setTab('manual');
    } catch (err) {
      setExtractError(err.response?.data?.error || 'Could not read the image. Please try a clearer photo.');
    } finally {
      setExtracting(false);
    }
  };

  const handleSave = async () => {
    if (!form.customer_name.trim()) { setError('Customer name is required'); return; }
    if (!form.delivery_deadline) { setError('Delivery deadline is required'); return; }
    // advance and balance are compulsory; 0 is fine (nothing paid yet / fully paid)
    if (String(form.advance ?? '').trim() === '') { setTab('manual'); setError('Advance (BR) is required. Enter 0 if nothing has been paid.'); return; }
    if (String(form.balance ?? '').trim() === '') { setTab('manual'); setError('Balance is required. Enter 0 if it is fully paid.'); return; }
    setSaving(true);
    setError('');
    try {
      if (order?.id) {
        await api.put(`/orders/${order.id}`, form);
      } else {
        await api.post('/orders', { ...form, line_items: lineItems });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save order');
    } finally {
      setSaving(false);
    }
  };

  const f = (field) => ({
    value: form[field],
    onChange: (e) => setForm({ ...form, [field]: e.target.value }),
  });

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl max-h-[90vh] flex flex-col"
           onClick={(e) => e.stopPropagation()}>

        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b flex-shrink-0">
          <h2 className="text-lg font-semibold text-gray-900">
            {order ? 'Edit Order' : 'Add Order'}
          </h2>
          <button onClick={onClose} className="p-1 hover:bg-gray-100 rounded-full transition-colors">
            <X className="w-5 h-5 text-gray-400" />
          </button>
        </div>

        {/* Tabs — only shown for new orders */}
        {!order && (
          <div className="flex border-b flex-shrink-0">
            <TabBtn active={tab === 'scan'} onClick={() => setTab('scan')} icon={<Camera className="w-4 h-4" />} label="Scan Photo" />
            <TabBtn active={tab === 'manual'} onClick={() => setTab('manual')} icon={<Edit3 className="w-4 h-4" />} label="Manual Entry" />
          </div>
        )}

        <div className="overflow-y-auto flex-1">
          {/* ── SCAN TAB ──────────────────────────────────── */}
          {tab === 'scan' && !order && (
            <div className="p-5 space-y-4">
              {/* Thumbnails grid */}
              {images.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {images.map((img, idx) => (
                    <div key={idx} className="relative rounded-lg overflow-hidden border border-gray-200 aspect-square bg-gray-50">
                      <img src={img.preview} alt={`Page ${idx + 1}`} className="w-full h-full object-cover" />
                      <button
                        onClick={() => removeImage(idx)}
                        className="absolute top-1 right-1 bg-black/60 hover:bg-red-600 text-white rounded-full p-0.5 transition-colors"
                      >
                        <X className="w-3 h-3" />
                      </button>
                      <span className="absolute bottom-1 left-1 bg-black/50 text-white text-[10px] px-1 rounded">
                        {idx + 1}
                      </span>
                    </div>
                  ))}
                  {images.length < 3 && (
                    <button
                      onClick={() => fileRef.current?.click()}
                      className="aspect-square rounded-lg border-2 border-dashed border-gray-200 hover:border-blue-300 hover:bg-blue-50/40 flex flex-col items-center justify-center gap-1 transition-colors"
                    >
                      <Plus className="w-5 h-5 text-gray-400" />
                      <span className="text-[10px] text-gray-400">Add page</span>
                    </button>
                  )}
                </div>
              )}

              {/* Drop zone — shown when no images yet */}
              {images.length === 0 && (
                <div
                  className="border-2 border-dashed rounded-xl p-6 text-center transition-colors border-gray-200"
                  onDrop={handleDrop}
                  onDragOver={(e) => e.preventDefault()}
                >
                  <p className="text-sm font-medium text-gray-600 mb-3">Add order photo(s)</p>
                  <div className="flex gap-3 justify-center">
                    <button type="button"
                      onClick={() => cameraRef.current?.click()}
                      className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 transition-colors">
                      <Camera className="w-4 h-4" /> Take Photo
                    </button>
                    <button type="button"
                      onClick={() => fileRef.current?.click()}
                      className="flex items-center gap-2 px-4 py-2 bg-gray-100 text-gray-700 text-sm font-medium rounded-lg hover:bg-gray-200 transition-colors">
                      <Upload className="w-4 h-4" /> From Gallery
                    </button>
                  </div>
                  <p className="text-xs text-gray-400 mt-3">Up to 3 pages — JPG, PNG, HEIC</p>
                </div>
              )}

              {/* Camera input — single capture, rear camera */}
              <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => addImages(e.target.files)}
              />
              {/* Gallery input — multi-select */}
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => addImages(e.target.files)}
              />

              {images.length > 0 && (
                <p className="text-xs text-center text-gray-400">
                  {images.length}/3 page{images.length !== 1 ? 's' : ''} — all pages are read together
                </p>
              )}

              {extractError && (
                <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2.5 rounded-lg">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  {extractError}
                </div>
              )}

              {extracted && (
                <div className="flex items-center gap-2 bg-green-50 border border-green-200 text-green-700 text-sm px-3 py-2.5 rounded-lg">
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  Details extracted! Review them in the form.
                </div>
              )}

              <button
                onClick={handleExtract}
                disabled={!images.length || extracting}
                className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold py-3 rounded-xl transition-colors"
              >
                {extracting ? (
                  <><Loader2 className="w-4 h-4 animate-spin" /> Reading {images.length > 1 ? `${images.length} pages` : 'order'}...</>
                ) : (
                  <><Camera className="w-4 h-4" /> Extract Order Details</>
                )}
              </button>

              <p className="text-xs text-center text-gray-400">
                AI reads all pages together and fills in fields automatically
              </p>
            </div>
          )}

          {/* ── MANUAL / REVIEW FORM TAB ──────────────────── */}
          {(tab === 'manual' || order) && (
            <div className="p-5 space-y-4">
              {extracted && (
                <div className="bg-green-50 border border-green-200 text-green-700 text-sm px-3 py-2 rounded-lg space-y-1">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                    Fields filled from photo — please review before saving
                  </div>
                  {lineItems.length > 0 && (
                    <p className="text-xs text-green-600 pl-6">
                      {lineItems.length} product{lineItems.length !== 1 ? 's' : ''} extracted — will appear in Split Bill
                    </p>
                  )}
                </div>
              )}

              {error && (
                <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-3 py-2 rounded-lg">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <Field label="Order Number" className="col-span-1">
                  <input type="text" placeholder="ORD-001" className={INPUT} {...f('order_number')} />
                </Field>
                <Field label="Status" className="col-span-1">
                  <select className={INPUT} {...f('status')}>
                    <option value="pending">Pending</option>
                    <option value="shipped">Shipped</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </Field>
              </div>

              <Field label="Customer Name *">
                <input type="text" placeholder="e.g. Tata Steel Industries" className={INPUT} {...f('customer_name')} />
              </Field>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Salesman Name">
                  <input
                    type="text"
                    placeholder="e.g. Raj Sharma"
                    className={INPUT}
                    list="salesman-list"
                    value={form.salesman_name}
                    onChange={handleSalesmanNameChange}
                  />
                  <datalist id="salesman-list">
                    {salesmen.map(s => <option key={s.id} value={s.name} />)}
                  </datalist>
                </Field>
                <Field label="Customer Phone">
                  <input type="tel" inputMode="tel" placeholder="e.g. 98765 43210" className={INPUT} {...f('customer_phone')} />
                </Field>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Order Date">
                  <input type="date" className={INPUT} {...f('order_date')} />
                </Field>
                <Field label="Delivery Deadline *">
                  <input type="date" className={INPUT} {...f('delivery_deadline')} />
                </Field>
              </div>

              <Field label="Amount (₹)">
                <input type="number" placeholder="e.g. 125000" className={INPUT} {...f('amount')} />
              </Field>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Advance / BR (₹) *">
                  <input type="number" placeholder="Paid" className={INPUT} {...f('advance')} />
                </Field>
                <Field label="Balance (₹) *">
                  <input type="number" placeholder="Left to pay" className={INPUT} {...f('balance')} />
                </Field>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {(tab === 'manual' || order) && (
          <div className="p-5 border-t flex-shrink-0">
            <button
              onClick={handleSave}
              disabled={saving}
              className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold py-3 rounded-xl transition-colors"
            >
              {saving ? (
                <><Loader2 className="w-4 h-4 animate-spin" /> Saving...</>
              ) : (
                <><Save className="w-4 h-4" /> {order ? 'Save Changes' : 'Add Order'}</>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const INPUT = 'w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white';

function Field({ label, children, className = '' }) {
  return (
    <div className={className}>
      <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
      {children}
    </div>
  );
}

function TabBtn({ active, onClick, icon, label }) {
  return (
    <button
      onClick={onClick}
      className={`flex-1 flex items-center justify-center gap-2 py-3 text-sm font-medium border-b-2 transition-colors ${
        active ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'
      }`}
    >
      {icon}{label}
    </button>
  );
}
