-- Archivos del grupo para proyectar: carpetas (avisos, prédicas, PowerPoint/PDF importados) con sus imágenes.
CREATE TABLE IF NOT EXISTS media_folders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  kind VARCHAR(12) NOT NULL DEFAULT 'folder',   -- folder | pptx | pdf
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS media_folders_group ON media_folders(group_id);
ALTER TABLE group_backgrounds ADD COLUMN IF NOT EXISTS folder_id UUID REFERENCES media_folders(id) ON DELETE SET NULL;
ALTER TABLE group_backgrounds ADD COLUMN IF NOT EXISTS position INT;
CREATE INDEX IF NOT EXISTS group_backgrounds_folder ON group_backgrounds(folder_id);
