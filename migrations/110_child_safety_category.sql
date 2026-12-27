-- Add one recognized report category; no content is copied or reclassified.
ALTER TABLE reports DROP CONSTRAINT reports_category_check;
ALTER TABLE reports ADD CONSTRAINT reports_category_check CHECK (category IN (
  'child_safety', 'doxxing', 'harassment', 'threats', 'hate', 'sexual_content',
  'nonconsensual_intimate_imagery', 'graphic_violence', 'impersonation', 'spam'
));
