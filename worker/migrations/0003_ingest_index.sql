CREATE INDEX idx_ingest_device_result ON ingest_log(device_id, result);
CREATE INDEX idx_events_device_received ON events(device_id, server_received_at DESC);
