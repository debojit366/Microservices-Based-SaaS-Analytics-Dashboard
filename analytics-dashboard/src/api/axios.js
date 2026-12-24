import axios from "axios";

const BASE_URL = import.meta.env.DEV ? "http://localhost:5004/api/v1" : "/api/v1";
const AUTH_URL = import.meta.env.DEV ? "http://localhost:5003/api/auth" : "/api/auth";

const API = axios.create({
  baseURL: BASE_URL,
  withCredentials: true,
});

// Queue management to prevent multiple simultaneous refresh requests
let refreshRequest;
let signingOut = false;

export async function endSession() {
  signingOut = true;
  try {
    await refreshRequest?.catch(() => {});
    await axios.post(`${AUTH_URL}/logout`, {}, { withCredentials: true, timeout: 10_000 });
    localStorage.removeItem("accessToken");
    localStorage.removeItem("apiKey");
  } finally {
    signingOut = false;
  }
}
let failedQueue = [];

// Release requests waiting on token refresh. They reuse the new token or receive the same failure.
const processQueue = (error, token = null) => {
  failedQueue.forEach((promise) => {
    if (error) {
      promise.reject(error);
    } else {
      promise.resolve(token);
    }
  });
  failedQueue = [];
};

// Request Interceptor
API.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem("accessToken");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response Interceptor
API.interceptors.response.use(
  (response) => response,
  async (error) => {
    // Keep the original request so it can be sent again after refreshing the session.
    const originalRequest = error.config;

    // Check if 401 and request was not already retried
    if (error.response?.status === 401 && !originalRequest._retry && !signingOut && !originalRequest.signal?.aborted) {
      if (refreshRequest) {
        // Queue parallel requests until token is refreshed
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            return API(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      refreshRequest = axios.post(`${AUTH_URL}/refresh`, {}, { withCredentials: true, timeout: 10_000 });

      try {
        const res = await refreshRequest;

        if (res.data?.success || res.data?.accessToken) {
          const newAccessToken = res.data.accessToken;

          localStorage.setItem("accessToken", newAccessToken);

          originalRequest.headers["Authorization"] = `Bearer ${newAccessToken}`;

          processQueue(null, newAccessToken);
          return API(originalRequest);
        }
      } catch (refreshError) {
        processQueue(refreshError, null);
        console.error("Session expired, please login again.", refreshError);
        
        if (!signingOut) {
          localStorage.removeItem("accessToken");
          window.location.href = "/";
        }
        return Promise.reject(refreshError);
      } finally {
        refreshRequest = undefined;
      }
    }

    return Promise.reject(error);
  }
);

export default API;
