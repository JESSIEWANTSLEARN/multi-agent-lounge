import { useEffect, useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { BOT_PALETTES } from '../data/presets.js';

export function BotModal({ open, bot, canDelete, onClose, onSave, onDelete }) {
  const dialogRef = useRef(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [personality, setPersonality] = useState('');
  const [paletteIdx, setPaletteIdx] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (bot) {
      setName(bot.name || '');
      setRole(bot.role || '');
      setPersonality(bot.personality || '');
      const found = BOT_PALETTES.findIndex((p) => p.color === bot.color);
      setPaletteIdx(found >= 0 ? found : 0);
    } else {
      setName('');
      setRole('');
      setPersonality('');
      setPaletteIdx(Math.floor(Math.random() * BOT_PALETTES.length));
    }
  }, [open, bot]);

  const handleBackdropClick = (e) => {
    if (e.target === dialogRef.current) onClose();
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!name.trim() || !role.trim()) return;
    const palette = BOT_PALETTES[paletteIdx] || BOT_PALETTES[0];
    onSave({
      id: bot?.id || `bot-${Date.now().toString(36)}`,
      name: name.trim(),
      role: role.trim(),
      personality:
        personality.trim() || 'Constructive, concise teammate who brings fresh perspectives.',
      color: palette.color,
      shirt: palette.shirt,
      hair: palette.hair,
      skin: palette.skin,
      pitch: bot?.pitch || 360 + paletteIdx * 45,
      homeZone: bot?.homeZone || 'table_s',
    });
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="lounge-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={handleBackdropClick}
    >
      <div className="dialog-card">
        <div className="dialog-header">
          <h2>{bot ? `Edit ${bot.name}` : 'Add New AI Bot'}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="dialog-form">
          <label className="field">
            <span>Bot Name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Elena"
              maxLength={24}
              required
            />
          </label>

          <label className="field">
            <span>Role / Specialty</span>
            <input
              type="text"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="e.g. Security Engineer"
              maxLength={48}
              required
            />
          </label>

          <label className="field">
            <span>Personality & Speaking Style</span>
            <textarea
              rows={3}
              value={personality}
              onChange={(e) => setPersonality(e.target.value)}
              placeholder="How should this bot talk, challenge ideas, or help?"
              maxLength={240}
            />
          </label>

          <div className="field">
            <span>Avatar Color & Outfit</span>
            <div className="palette-row">
              {BOT_PALETTES.map((p, idx) => (
                <button
                  key={p.color}
                  type="button"
                  className={`palette-dot ${paletteIdx === idx ? 'selected' : ''}`}
                  style={{ background: p.color }}
                  onClick={() => setPaletteIdx(idx)}
                  aria-label={`Color palette ${idx + 1}`}
                />
              ))}
            </div>
          </div>

          <div className="dialog-actions">
            {bot && canDelete && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  onDelete(bot.id);
                  onClose();
                }}
              >
                <Trash2 size={15} /> Remove
              </button>
            )}
            <div className="spacer" />
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              {bot ? 'Save Persona' : 'Add to Lounge'}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
