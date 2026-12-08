import { randomUUID } from 'node:crypto';
import { publishEvent } from '../config/eventPublisher.js';

const isIdentifier = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_:-]{0,127}$/.test(value);

export async function trackEvent(req, res) {
  const {
    eventType: rawType, eventId = randomUUID(), visitorId,
    timestamp = new Date().toISOString(), userId: _accountId, ...metadata
  } = req.body ?? {};
  const eventType = typeof rawType === 'string' ? rawType.trim() : '';

  if (!eventType || eventType.length > 128 || /[.$\0]/.test(eventType)
    || ['__proto__', 'prototype', 'constructor'].includes(eventType)) {
    return res.status(400).json({ success: false, error: 'Invalid eventType' });
  }
  if (!isIdentifier(eventId) || eventId.startsWith('legacy:')) {
    return res.status(400).json({ success: false, error: 'Invalid eventId' });
  }
  if (visitorId !== undefined && !isIdentifier(visitorId)) {
    return res.status(400).json({ success: false, error: 'Invalid visitorId' });
  }
  if (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp))) {
    return res.status(400).json({ success: false, error: 'Invalid timestamp' });
  }

  try {
    await publishEvent({
      ...metadata, userId: req.user.userId, eventId, visitorId, eventType,
      timestamp: new Date(timestamp).toISOString(),
    });
    return res.status(202).json({ success: true, eventId, message: 'Event accepted and queued.' });
  } catch (error) {
    console.error('Event publish failed:', error.message);
    return res.status(503).json({ success: false, eventId, error: 'Event queue unavailable' });
  }
}
