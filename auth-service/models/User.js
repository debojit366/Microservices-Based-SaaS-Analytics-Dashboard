import mongoose from 'mongoose';

// Define the shared users collection where auth stores the password hash, API key, and refresh token.
const UserSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    apiKey: { type: String, required: true, unique: true, index: true },
    refreshToken: { type: String, default: null },
    sessionId: { type: String, default: null },
    createdAt: { type: Date, default: Date.now }
});

const User = mongoose.model('User', UserSchema);
export default User;