import { randomUUID } from 'node:crypto';
import { publishEvent } from '../config/eventPublisher.js';

import { recordPublishFailure, writeTrace } from '../config/eventTrace.js';

const isIdentifier = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_:-]{0,127}$/.test(value);

export async function trackEvent(req, res) {
  // A caller can reuse its eventId after a failed request. The API-key middleware
  // supplies the account ID separately, and visitorId identifies a visitor within that account.
  const {
    eventType: rawType, eventId = randomUUID(), visitorId,
    timestamp = new Date().toISOString(), userId: _accountId, ...metadata
  } = req.body ?? {};
  const eventType = typeof rawType === 'string' ? rawType.trim() : '';

  // The daily rollup uses eventType as a MongoDB map key, so validate it before queueing.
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

  const serverReceivedAt = res.locals.serverReceivedAt;
  const acceptedAt = new Date();
  await writeTrace(req.id, { $setOnInsert: {
    userId: String(req.user.userId), eventId, eventType, serverReceivedAt, acceptedAt,
    publishStatus: 'accepted', expiresAt: new Date(acceptedAt.getTime() + 7 * 86_400_000),
  } }, { upsert: true });
  const publishStartedAt = new Date();

  try {
    // Return 202 after RabbitMQ confirms receipt. The worker processes the event separately.
    await publishEvent({
      ...metadata, userId: req.user.userId, eventId, visitorId, eventType,
      timestamp: new Date(timestamp).toISOString(),
    }, req.id, serverReceivedAt);
    await writeTrace(req.id, { $set: { publishStatus: 'queued', publishStartedAt, queuedAt: new Date() } });
    req.log.debug({ eventId }, 'Event queued');
    return res.status(202).json({ success: true, eventId, message: 'Event accepted and queued.' });
  } catch (error) {
    const publishFailedAt = new Date();
    await Promise.all([
      writeTrace(req.id, { $set: { publishStatus: 'publish_failed', publishStartedAt, publishFailedAt } }),
      recordPublishFailure(String(req.user.userId), eventId, req.id, publishFailedAt),
    ]);
    req.log.error({ err: error, eventId }, 'Event publish failed');
    return res.status(503).json({ success: false, eventId, error: 'Event queue unavailable' });
  }
}
