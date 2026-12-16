import { useState } from 'react';
import { X, Camera, ImagePlus, Loader, CheckCircle, AlertTriangle, Undo2 } from 'lucide-react';
import api from '../api/client';

const MAX_PHOTOS = 6;

// Shrinks a photo before upload (same as the order scan) so 6 photos upload quickly.
function compressImage(file) {
  return new Promise((resolve) => {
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
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
}

const label = o => `${o.order_number} – ${o.customer_name}${o.salesman_name ? ` (${o.salesman_name})` : ''}`;
const readText = r => [r.order_number, r.customer_name].filter(Boolean).join(' / ');

// Complete Orders: anyone uploads up to 6 photos (bill, challan, delivery photo); the server reads
// each one, finds the matching open order (whoever it belongs to) and marks it completed.
export default function BulkCompleteModal({ onClose }) {
  const [photos, setPhotos] = useState([]); // [{ file, preview }]
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState(null);
  const [undone, setUndone] = useState({}); // order id -> 'undoing' | 'undone'
  const [changed, setChanged] = useState(false);

  const addPhotos = async (fileList) => {
    const picked = Array.from(fileList || []).filter(f => f.type.startsWith('image/'));
    if (!picked.length) return;
    const room = MAX_PHOTOS - photos.length;
    if (picked.length > room) setError(`Up to ${MAX_PHOTOS} photos at a time — only the first ${Math.max(room, 0)} were added.`);
    else setError('');
    const small = await Promise.all(picked.slice(0, Math.max(room, 0)).map(compressImage));
    setPhotos(prev => [...prev, ...small.map(f => ({ file: f, preview: URL.createObjectURL(f) }))].slice(0, MAX_PHOTOS));
  };

  const removePhoto = i => setPhotos(prev => prev.filter((_, j) => j !== i));

  const submit = async () => {
    if (!photos.length) return;
    setBusy(true); setError('');
    try {
      const fd = new FormData();
      photos.forEach(p => fd.append('photos', p.file));
      fd.append('uploaded_by', localStorage.getItem('salesmanName') || '');
      const { data } = await api.post('/orders/complete-from-photos', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setResults(data.results || []);
      if (data.completed) setChanged(true);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not complete orders. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const undo = async (id) => {
    setUndone(u => ({ ...u, [id]: 'undoing' }));
    try {
      await api.patch(`/orders/${id}/status`, { status: 'pending' });
      setUndone(u => ({ ...u, [id]: 'undone' }));
    } catch {
      setUndone(u => { const { [id]: _, ...rest } = u; return rest; });
    }
  };

  const close = () => {
    if (changed) window.dispatchEvent(new Event('orders-changed')); // lists reload
    onClose();
  };

  const completedCount = results ? results.reduce((n, p) => n + p.matches.filter(m => m.result === 'completed' && undone[m.order.id] !== 'undone').length, 0) : 0;

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-end sm:items-center justify-center" onClick={close}>
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 sticky top-0 bg-white">
          <h2 className="text-lg font-bold text-gray-900">Complete Orders</h2>
          <button onClick={close} className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100" aria-label="Close"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5">
          {!results && (<>
            <p className="text-sm text-gray-500 mb-4">
              Add up to {MAX_PHOTOS} photos — a bill, challan or delivery photo for each order. The order number
              or customer name must be readable. Matching orders are marked completed, with the photo saved as proof.
            </p>

            {photos.length > 0 && (
              <div className="grid grid-cols-3 gap-2 mb-4">
                {photos.map((p, i) => (
                  <div key={i} className="relative aspect-square rounded-lg overflow-hidden border border-gray-200">
                    <img src={p.preview} alt="" className="w-full h-full object-cover" />
                    {!busy && (
                      <button onClick={() => removePhoto(i)} className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-0.5" aria-label="Remove photo">
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {photos.length < MAX_PHOTOS && !busy && (
              <div className="grid grid-cols-2 gap-2 mb-4">
                <label className="flex items-center justify-center gap-2 py-3 border-2 border-dashed border-gray-300 rounded-xl text-sm font-medium text-gray-600 cursor-pointer hover:border-blue-400 hover:text-blue-600">
                  <Camera className="w-4 h-4" /> Take photo
                  <input type="file" accept="image/*" capture="environment" className="hidden"
                    onChange={e => { addPhotos(e.target.files); e.target.value = ''; }} />
                </label>
                <label className="flex items-center justify-center gap-2 py-3 border-2 border-dashed border-gray-300 rounded-xl text-sm font-medium text-gray-600 cursor-pointer hover:border-blue-400 hover:text-blue-600">
                  <ImagePlus className="w-4 h-4" /> Choose photos
                  <input type="file" accept="image/*" multiple className="hidden"
                    onChange={e => { addPhotos(e.target.files); e.target.value = ''; }} />
                </label>
              </div>
            )}

            {error && <div className="mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-600">{error}</div>}

            <button onClick={submit} disabled={!photos.length || busy}
              className="w-full flex items-center justify-center gap-2 py-3.5 bg-green-500 hover:bg-green-600 disabled:bg-green-300 text-white font-semibold rounded-xl transition-colors">
              {busy ? <><Loader className="w-5 h-5 animate-spin" /> Reading {photos.length} photo{photos.length > 1 ? 's' : ''}…</>
                    : <><CheckCircle className="w-5 h-5" /> Complete Orders{photos.length ? ` (${photos.length} photo${photos.length > 1 ? 's' : ''})` : ''}</>}
            </button>
          </>)}

          {results && (<>
            <p className="text-sm font-semibold text-gray-800 mb-3">
              {completedCount ? `${completedCount} order${completedCount > 1 ? 's' : ''} completed.` : 'No orders were completed.'}
            </p>
            <div className="space-y-3">
              {results.map(p => (
                <div key={p.index} className="flex gap-3 p-3 border border-gray-200 rounded-xl">
                  {photos[p.index] && <img src={photos[p.index].preview} alt="" className="w-14 h-14 rounded-lg object-cover shrink-0" />}
                  <div className="flex-1 min-w-0 space-y-1.5 text-sm">
                    {p.error && <p className="flex gap-1.5 text-amber-700"><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />{p.error}</p>}
                    {p.matches.map((m, k) => (
                      <div key={k}>
                        {m.result === 'completed' && (
                          <div className="flex items-start justify-between gap-2">
                            <p className={`flex gap-1.5 ${undone[m.order.id] === 'undone' ? 'text-gray-400 line-through' : 'text-green-700'}`}>
                              <CheckCircle className="w-4 h-4 shrink-0 mt-0.5" />Completed: {label(m.order)}
                            </p>
                            {undone[m.order.id] !== 'undone' && (
                              <button onClick={() => undo(m.order.id)} disabled={undone[m.order.id] === 'undoing'}
                                className="flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800 shrink-0">
                                <Undo2 className="w-3.5 h-3.5" />{undone[m.order.id] === 'undoing' ? '…' : 'Undo'}
                              </button>
                            )}
                          </div>
                        )}
                        {m.result === 'already_completed' && (
                          <p className="flex gap-1.5 text-gray-500"><CheckCircle className="w-4 h-4 shrink-0 mt-0.5" />Already completed: {label(m.order)}</p>
                        )}
                        {m.result === 'ambiguous' && (
                          <p className="flex gap-1.5 text-amber-700"><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>Read “{readText(m.read)}”, which fits several orders: {m.orders.map(label).join('; ')}. Not completed — complete the right one from its order card.</span></p>
                        )}
                        {m.result === 'no_match' && (
                          <p className="flex gap-1.5 text-amber-700"><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>Read “{readText(m.read)}”, but no open order matches it.</span></p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2 mt-5">
              <button onClick={() => { setResults(null); setPhotos([]); setUndone({}); }}
                className="py-3 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50">More photos</button>
              <button onClick={close} className="py-3 bg-blue-600 hover:bg-blue-700 rounded-xl text-sm font-semibold text-white">Done</button>
            </div>
          </>)}
        </div>
      </div>
    </div>
  );
}
