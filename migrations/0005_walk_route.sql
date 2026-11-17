-- 散步路線：定位點 JSON [[lat,lng],...]（只有家人看得到）
ALTER TABLE walks ADD COLUMN route TEXT;
