import mongoose from 'mongoose';

const statuses = ['accepted', 'queued', 'processing', 'stored', 'duplicate', 'retrying', 'dead_lettered', 'publish_failed'];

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
