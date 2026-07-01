const axios = require("axios");
const { config } = require("./config");

function decodeJwtPayload(token) {
  if (!token) {
    return null;
  }

  try {
    const [, payload] = String(token).split(".");
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch (error) {
    return null;
  }
}

class BubeeApi {
  constructor() {
    this.http = axios.create({
      baseURL: config.bubee.baseUrl,
      timeout: 15000,
      headers: {
        accept: "application/json",
        origin: config.bubee.origin,
        referer: config.bubee.referer,
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
        "x-user-agent": config.bubee.xUserAgent
      }
    });
    this.auth = {
      accessToken: "",
      refreshToken: "",
      accessPayload: null,
      refreshPayload: null,
      loginUser: null
    };
    this.refreshPromise = null;
  }

  setTokens(accessToken, refreshToken) {
    this.auth.accessToken = accessToken || "";
    this.auth.refreshToken = refreshToken || "";
    this.auth.accessPayload = decodeJwtPayload(accessToken);
    this.auth.refreshPayload = decodeJwtPayload(refreshToken);
  }

  getLoginNickname() {
    return this.auth.loginUser?.nick || "";
  }

  isTokenFresh(payload, minSecondsRemaining = 30) {
    if (!payload?.exp) {
      return false;
    }

    return payload.exp - Math.floor(Date.now() / 1000) > minSecondsRemaining;
  }

  async login() {
    const response = await this.http.post(`/sites/${config.bubee.siteKey}/user/login-proc`, {
      mode: "id",
      id: config.bubee.loginId,
      pass: config.bubee.loginPassword,
      phone_country_num: config.bubee.phoneCountryNum,
      phone: config.bubee.phone
    });

    const data = response.data || {};
    const tokenSet = data?.jwttoken || {};
    this.auth.loginUser = Array.isArray(data?.member_group_list) ? data.member_group_list[0] || null : null;
    this.setTokens(tokenSet.access_token, tokenSet.refresh_token);
    return data;
  }

  async refreshAccessToken() {
    if (!this.auth.refreshToken) {
      await this.login();
      return this.auth.accessToken;
    }

    const response = await this.http.post(`/sites/${config.bubee.siteKey}/token/issuetoken`, {
      refresh_token: this.auth.refreshToken
    });

    const data = response.data || {};

    if (!data?.access_token) {
      throw new Error("token_refresh_failed");
    }

    this.setTokens(data.access_token, data.refresh_token || this.auth.refreshToken);
    return this.auth.accessToken;
  }

  async ensureAccessToken() {
    if (this.isTokenFresh(this.auth.accessPayload, 30)) {
      return this.auth.accessToken;
    }

    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async () => {
      try {
        if (this.auth.refreshToken && this.isTokenFresh(this.auth.refreshPayload, 60)) {
          return await this.refreshAccessToken();
        }

        await this.login();
        return this.auth.accessToken;
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  async authedRequest(options) {
    const accessToken = await this.ensureAccessToken();

    try {
      const response = await this.http.request({
        ...options,
        headers: {
          ...(options?.headers || {}),
          authorization: `Bearer ${accessToken}`
        }
      });

      return response.data;
    } catch (error) {
      if (error?.response?.status === 401) {
        const nextAccessToken = await this.refreshAccessToken();
        const retryResponse = await this.http.request({
          ...options,
          headers: {
            ...(options?.headers || {}),
            authorization: `Bearer ${nextAccessToken}`
          }
        });

        return retryResponse.data;
      }

      throw error;
    }
  }

  async requestSocketToken() {
    return this.authedRequest({
      url: "/sockets",
      method: "POST"
    });
  }

  async probeLive(channelId) {
    try {
      const data = await this.authedRequest({
        url: `/streams/${channelId}/join`,
        method: "POST",
        data: {
          passwd: "",
          apply_hide_user: false,
          includes: "latest_talks"
        }
      });

      return {
        live: true,
        data
      };
    } catch (error) {
      const status = error?.response?.status;
      const message = String(
        error?.response?.data?.message ||
        error?.response?.data?.error ||
        error?.message ||
        ""
      );

      if (status === 400 || status === 404 || status === 410) {
        return {
          live: false,
          reason: message || "not_live"
        };
      }

      throw error;
    }
  }

  async fetchStreamUsers(channelId) {
    try {
      const data = await this.authedRequest({
        url: `/streams/${channelId}/users`,
        method: "GET"
      });

      const rows = Array.isArray(data?.users)
        ? data.users
        : Array.isArray(data?.list)
          ? data.list
          : Array.isArray(data?.data)
            ? data.data
            : Array.isArray(data)
              ? data
              : [];

      return rows;
    } catch (error) {
      return [];
    }
  }
}

module.exports = {
  BubeeApi,
  decodeJwtPayload
};
