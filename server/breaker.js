import crypto from 'node:crypto';

/**
 * Circuit Breaker — runaway/loop/token guardrail adapted from Munder Difflin's
 * MIT-licensed breaker architecture (steer -> constrain -> stop).
 */
export class CircuitBreaker {
  constructor(options = {}) {
    this.options = {
      enabled: options.enabled ?? true,
      hardStop: options.hardStop ?? true,
      repeatedToolLimit: options.repeatedToolLimit ?? 6,
      errorStormLimit: options.errorStormLimit ?? 4,
      tokenCapPerAgent: options.tokenCapPerAgent ?? 250_000,
    };
    this.agents = new Map();
  }

  getState(agentId) {
    let s = this.agents.get(agentId);
    if (!s) {
      s = {
        level: 'healthy', // 'healthy' | 'steering' | 'constrained' | 'stopped'
        cause: null, // 'repeat_loop' | 'error_storm' | 'spend' | null
        reason: '',
        repeatKey: null,
        repeatCount: 0,
        errorCount: 0,
        tokensUsed: 0,
        updatedAt: new Date().toISOString(),
      };
      this.agents.set(agentId, s);
    }
    return s;
  }

  reset(agentId) {
    this.agents.delete(agentId);
  }

  recordToolCall(agentId, toolName, paramHint = '') {
    if (!this.options.enabled) return this.getState(agentId);
    const s = this.getState(agentId);
    const key = crypto
      .createHash('sha1')
      .update(`${toolName}:${paramHint}`)
      .digest('hex')
      .slice(0, 12);

    if (key === s.repeatKey) {
      s.repeatCount += 1;
    } else {
      s.repeatKey = key;
      s.repeatCount = 1;
      s.errorCount = 0; // Distinct tool call = progress
      if (s.level === 'steering' && s.cause === 'repeat_loop') {
        s.level = 'healthy';
        s.cause = null;
        s.reason = '';
      }
    }

    if (s.repeatCount >= this.options.repeatedToolLimit) {
      s.level = this.options.hardStop ? 'stopped' : 'constrained';
      s.cause = 'repeat_loop';
      s.reason = `Repeated identical tool call (${toolName}) ${s.repeatCount}x in a row`;
    } else if (s.repeatCount >= Math.max(3, this.options.repeatedToolLimit - 2)) {
      s.level = 'steering';
      s.cause = 'repeat_loop';
      s.reason = `Potential loop on ${toolName} (${s.repeatCount}/${this.options.repeatedToolLimit})`;
    }

    s.updatedAt = new Date().toISOString();
    return { ...s };
  }

  recordError(agentId, message = '') {
    if (!this.options.enabled) return this.getState(agentId);
    const s = this.getState(agentId);
    s.errorCount += 1;

    if (s.errorCount >= this.options.errorStormLimit) {
      s.level = this.options.hardStop ? 'stopped' : 'constrained';
      s.cause = 'error_storm';
      s.reason = `Error storm (${s.errorCount} consecutive errors): ${String(message).slice(0, 80)}`;
    } else if (s.errorCount >= Math.max(2, this.options.errorStormLimit - 1)) {
      s.level = 'steering';
      s.cause = 'error_storm';
      s.reason = `Consecutive tool errors (${s.errorCount}/${this.options.errorStormLimit})`;
    }

    s.updatedAt = new Date().toISOString();
    return { ...s };
  }

  recordTokens(agentId, cumulativeTokens) {
    if (!this.options.enabled) return this.getState(agentId);
    const s = this.getState(agentId);
    s.tokensUsed = Number(cumulativeTokens || 0);

    if (this.options.tokenCapPerAgent > 0) {
      if (s.tokensUsed >= this.options.tokenCapPerAgent) {
        s.level = this.options.hardStop ? 'stopped' : 'constrained';
        s.cause = 'spend';
        s.reason = `Reached token cap (${s.tokensUsed.toLocaleString()} / ${this.options.tokenCapPerAgent.toLocaleString()})`;
      } else if (s.tokensUsed >= this.options.tokenCapPerAgent * 0.8) {
        if (s.level === 'healthy') {
          s.level = 'steering';
          s.cause = 'spend';
          s.reason = `Approaching token cap (${Math.round((s.tokensUsed / this.options.tokenCapPerAgent) * 100)}%)`;
        }
      }
    }

    s.updatedAt = new Date().toISOString();
    return { ...s };
  }

  snapshot() {
    const out = {};
    for (const [id, s] of this.agents.entries()) {
      out[id] = { ...s };
    }
    return out;
  }
}
