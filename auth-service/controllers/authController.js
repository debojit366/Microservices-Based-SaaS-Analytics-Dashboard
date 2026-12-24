import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import User from '../models/User.js';
import redisClient from '../config/redis.js';



// Sign a short-lived access token for API requests and a longer-lived refresh token for renewing the session.
const generateTokens = (userId, sessionId) => {
    const accessToken = jwt.sign(
        { userId },                          
        process.env.JWT_ACCESS_SECRET,      
        { expiresIn: '15m' }                 
    );
    
    const refreshToken = jwt.sign(
        { userId, sessionId },
        process.env.JWT_REFRESH_SECRET,
        { expiresIn: '7d', jwtid: crypto.randomUUID() }
    );
    
    return { accessToken, refreshToken };   
};



const refreshCookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
};
const refreshCookieMaxAge = 7 * 24 * 60 * 60 * 1000;

// Derive the same session ID on refresh and logout for cookies issued before session IDs were added.
const getSessionId = (claims, token) =>
    claims.sessionId ?? crypto.createHash('sha256').update(token).digest('hex');

const validCredentials = (email, password) =>
    typeof email === 'string' && email.length <= 254 && email.trim().length > 0 &&
    typeof password === 'string' && password.length > 0;

const invalidCredentials = (res) =>
    res.status(400).json({ success: false, error: 'Email and password must be non-empty strings' });

// Create an account with a hashed password and API key, then issue its first session tokens.
export const signup = async (req, res) => {
    try {
        const { email, password } = req.body ?? {};
        if (!validCredentials(email, password)) return invalidCredentials(res);

        const existingUser = await User.findOne({ email });

        if (existingUser) {
            return res.status(400).json({
                success: false,
                error: "User already exists"
            });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const apiKey = "sk_" + crypto.randomBytes(24).toString("hex");

        const user = new User({
            email,
            password: hashedPassword,
            apiKey
        });

        user.sessionId = crypto.randomUUID();
        const { accessToken, refreshToken } = generateTokens(user._id, user.sessionId);

        user.refreshToken = refreshToken;

        await user.save();
        const cacheData = {
            userId: user._id.toString()
        }

        await redisClient.set(
            `apikey:${apiKey}`,
            JSON.stringify(cacheData)
        );

        res.cookie('refreshToken', refreshToken, { ...refreshCookieOptions, maxAge: refreshCookieMaxAge });

        res.status(201).json({
            success: true,
            accessToken,
            apiKey
        });
    } catch (err) {
        req.log.error({ err }, 'Signup failed');
        res.status(500).json({
            success: false,
            error: "Internal server error"
        });
    }
};

// Verify the password against its stored hash and issue fresh tokens for the account.
export const login = async (req, res) => {
    try {
        const { email, password } = req.body ?? {};
        if (!validCredentials(email, password)) return invalidCredentials(res);

        const user = await User.findOne({ email });

        if (!user || !(await bcrypt.compare(password, user.password))) {
            return res.status(401).json({ success: false, error: 'Invalid credentials' });
        }

        user.sessionId = crypto.randomUUID();
        const { accessToken, refreshToken } = generateTokens(user._id, user.sessionId);

        user.refreshToken = refreshToken;
        await user.save();

        const cacheData = {
            userId: user._id.toString()
        }

        await redisClient.set(
            `apikey:${user.apiKey}`,
            JSON.stringify(cacheData),
            {
            EX: 3600
        }
        );

        res.cookie('refreshToken', refreshToken, { ...refreshCookieOptions, maxAge: refreshCookieMaxAge });

        res.json({ success: true, accessToken, apiKey: user.apiKey });
    } catch (err) {
        req.log.error({ err }, 'Login failed');
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
};

// Read the refresh cookie, verify it against the stored token, and rotate it when issuing fresh credentials.
export const refresh = async (req, res) => {
    try {
        const refreshToken = req.cookies.refreshToken;  
        if (!refreshToken) {
            return res.status(401).json({ success: false, error: 'No refresh token' });
        }

        const claims = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET, { algorithms: ['HS256'] });
        const sessionId = getSessionId(claims, refreshToken);
        const { accessToken, refreshToken: newRefreshToken } = generateTokens(claims.userId, sessionId);

        const result = await User.updateOne(
            { _id: claims.userId, refreshToken },
            { $set: { refreshToken: newRefreshToken, sessionId } },
        );
        if (!result.matchedCount) {
            return res.status(403).json({ success: false, error: 'Invalid refresh token' });
        }

        res.cookie('refreshToken', newRefreshToken, { ...refreshCookieOptions, maxAge: refreshCookieMaxAge });

        res.json({ success: true, accessToken });
    } catch (err) {
        return res.status(403).json({ success: false, error: 'Invalid or expired refresh token' });
    }
};


// Clear the account's stored refresh token when the cookie identifies an account, then clear the cookie.
export const logout = async (req, res) => {
    try {
        const refreshToken = req.cookies.refreshToken;
        if (refreshToken) {
            let claims;
            try {
                claims = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET, { algorithms: ['HS256'] });
            } catch (error) {
                if (!(error instanceof jwt.JsonWebTokenError)) throw error;
            }

            if (claims?.userId) {
                const sessionId = getSessionId(claims, refreshToken);
                await User.updateOne(
                    { _id: claims.userId, $or: [{ sessionId }, { refreshToken }] },
                    { $set: { refreshToken: null, sessionId: null } },
                );
            }
        }
        res.clearCookie('refreshToken', refreshCookieOptions);
        res.json({ success: true, message: 'Logged out' });
    } catch (err) {
        req.log.error({ err }, 'Logout failed');
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
};