import mongoose from 'mongoose';

const statuses = ['accepted', 'queued', 'processing', 'stored', 'duplicate', 'retrying', 'dead_lettered', 'publish_failed'];

export async function getEventRecovery(req, res) {
    const asOf = new Date();
    const windowStart = new Date(asOf.getTime() - 7 * 86_400_000);
    try {
        const [counts] = await mongoose.connection.collection('eventoutcomes').aggregate([
            { $match: {
                userId: req.user.userId,
                kind: { $in: ['publish_failed', 'retrying', 'dead_lettered'] },
                at: { $gte: windowStart, $lte: asOf },
            } },
            { $group: { _id: { userId: '$userId', eventId: '$eventId' }, failedAt: { $min: '$at' } } },
            { $set: { storedKey: { userId: '$_id.userId', eventId: '$_id.eventId', kind: 'stored', key: null } } },
            { $lookup: { from: 'eventoutcomes', localField: 'storedKey', foreignField: '_id', as: 'commits' } },
            { $set: { storedAt: { $first: '$commits.at' } } },
            { $group: {
                _id: null,
                failed: { $sum: 1 },
                recovered: { $sum: { $cond: [{ $and: [
                    { $gte: ['$storedAt', '$failedAt'] }, { $lte: ['$storedAt', asOf] },
                ] }, 1, 0] } },
            } },
        ]).toArray();
        const { failed, recovered } = counts ?? { failed: 0, recovered: 0 };
        res.set('Cache-Control', 'no-store').json({ success: true, data: {
            windowStart, asOf, failed, recovered, recoveryRate: failed ? recovered / failed : null,
        } });
    } catch (err) {
        req.log.error({ err }, 'Event recovery query failed');
        res.status(500).json({ success: false, error: 'Could not load event recovery' });
    }
}

export async function getEventTraces(req, res) {
    const { status, eventId } = req.query;
    if (eventId !== undefined && (typeof eventId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_:-]{0,127}$/.test(eventId))) {
        return res.status(400).json({ success: false, error: 'Invalid event ID' });
    }
    if (status !== undefined && status !== 'failed' && !statuses.includes(status)) {
        return res.status(400).json({ success: false, error: 'Invalid trace status' });
    }
    try {
        const traces = await mongoose.connection.collection('eventtraces').aggregate([
            { $match: { userId: req.user.userId, expiresAt: { $gt: new Date() }, ...(eventId ? { eventId } : {}) } },
            { $addFields: { status: { $ifNull: ['$workerStatus', '$publishStatus'] } } },
            ...(status ? [{ $match: { status: status === 'failed' ? { $in: ['dead_lettered', 'publish_failed'] } : status } }] : []),
            { $sort: { acceptedAt: -1, _id: -1 } },
            { $limit: 50 },
            { $project: { userId: 0, expiresAt: 0, workerStatus: 0, publishStatus: 0 } },
        ]).toArray();
        res.set('Cache-Control', 'no-store').json({ success: true, data: traces });
    } catch (err) {
        req.log.error({ err }, 'Event trace query failed');
        res.status(500).json({ success: false, error: 'Could not load event traces' });
    }
}
