import type { ActionButtonKind } from './types';

export type TouchButtonId =
  | 'shoot'
  | 'fint'
  | 'sprint'
  | 'ball'
  | 'guard'
  | 'block'
  | 'steal';

export interface JoystickVisualState {
  active: boolean;
  originX: number;
  originY: number;
  knobX: number;
  knobY: number;
  stickX: number;
  stickY: number;
}

export interface InputFrameSnapshot {
  stickX: number;
  stickY: number;
  sprintHeld: boolean;
  isChargingShot: boolean;
  shootHoldMs: number;
  pumpFakeEdge: boolean;
  shootReleaseEdge: boolean;
  shootReleaseHoldMs: number;
  driveTriggerEdge: boolean;
  fintEdge: boolean;
  ballCallEdge: boolean;
  cameraCycleEdge: boolean;
  guardHeld: boolean;
  blockEdge: boolean;
  stealEdge: boolean;
  joystick: JoystickVisualState;
  sprintPointerActive: boolean;
  shootPointerActive: boolean;
  guardPointerActive: boolean;
}

const JOYSTICK_MAX_RADIUS = 54;
const JOYSTICK_DEAD_ZONE = 0.14;
export const PUMP_FAKE_TAP_THRESHOLD_MS = 150;

const ALL_TOUCH_BUTTONS: readonly TouchButtonId[] = [
  'shoot',
  'fint',
  'sprint',
  'ball',
  'guard',
  'block',
  'steal',
];

export class InputController {
  // Keyboard held state
  private keys = new Set<string>();

  // Contextual defense mode flag (switches Space/LMB/E/F/RMB to Block/Steal/Guard)
  private defenseMode = false;

  // Mouse held state (canvas left/right buttons)
  private mouseShootDown = false;
  private mouseShootDownTimeMs = 0;

  // Multi-touch isolated pointer IDs
  private joystickPointerId: number | null = null;
  private joystickOriginX = 0;
  private joystickOriginY = 0;
  private joystickCurX = 0;
  private joystickCurY = 0;
  private touchStickX = 0;
  private touchStickY = 0;

  private buttonPointers: Record<TouchButtonId, number | null> = {
    shoot: null,
    fint: null,
    sprint: null,
    ball: null,
    guard: null,
    block: null,
    steal: null,
  };
  private touchShootDownTimeMs = 0;
  private keyShootDownTimeMs = 0;
  private keyShootDown = false;

  // One-shot buffered edges consumed once per simulation step
  private pendingPumpFake = false;
  private pendingShootRelease = false;
  private pendingShootReleaseMs = 0;
  private pendingDriveTrigger = false;
  private pendingFint = false;
  private pendingBallCall = false;
  private pendingCameraCycle = false;
  private pendingBlock = false;
  private pendingSteal = false;

  // Prevent repeated keydown firing while key held
  private shootActionConsumedByDrive = false;

  public setDefenseMode(enabled: boolean): void {
    if (this.defenseMode === enabled) return;
    this.defenseMode = enabled;
    // Cancel active offense shot charge cleanly if possession flips
    this.mouseShootDown = false;
    this.keyShootDown = false;
    this.buttonPointers.shoot = null;
    this.buttonPointers.fint = null;
    this.buttonPointers.guard = null;
    this.buttonPointers.block = null;
    this.buttonPointers.steal = null;
    this.pendingPumpFake = false;
    this.pendingShootRelease = false;
    this.pendingShootReleaseMs = 0;
    this.pendingDriveTrigger = false;
    this.pendingFint = false;
    this.pendingBlock = false;
    this.pendingSteal = false;
    this.shootActionConsumedByDrive = false;
  }

  public isDefenseMode(): boolean {
    return this.defenseMode;
  }

  public clearAll(): void {
    this.keys.clear();
    this.mouseShootDown = false;
    this.keyShootDown = false;
    this.joystickPointerId = null;
    this.touchStickX = 0;
    this.touchStickY = 0;
    for (const btn of ALL_TOUCH_BUTTONS) {
      this.buttonPointers[btn] = null;
    }
    this.pendingPumpFake = false;
    this.pendingShootRelease = false;
    this.pendingShootReleaseMs = 0;
    this.pendingDriveTrigger = false;
    this.pendingFint = false;
    this.pendingBallCall = false;
    this.pendingCameraCycle = false;
    this.pendingBlock = false;
    this.pendingSteal = false;
    this.shootActionConsumedByDrive = false;
  }

  public getJoystickPointerId(): number | null {
    return this.joystickPointerId;
  }

  public handleJoystickPointerDown(
    pointerId: number,
    clientX: number,
    clientY: number,
    anchorOrigin?: { x: number; y: number },
  ): boolean {
    if (this.joystickPointerId !== null) return false;
    this.joystickPointerId = pointerId;
    this.joystickOriginX = anchorOrigin ? anchorOrigin.x : clientX;
    this.joystickOriginY = anchorOrigin ? anchorOrigin.y : clientY;
    this.joystickCurX = clientX;
    this.joystickCurY = clientY;
    this.recomputeTouchStick();
    return true;
  }

  public handleJoystickPointerMove(pointerId: number, clientX: number, clientY: number): boolean {
    if (this.joystickPointerId !== pointerId) return false;
    this.joystickCurX = clientX;
    this.joystickCurY = clientY;
    this.recomputeTouchStick();
    return true;
  }

  public handleJoystickPointerUp(pointerId: number): boolean {
    if (this.joystickPointerId !== pointerId) return false;
    this.joystickPointerId = null;
    this.touchStickX = 0;
    this.touchStickY = 0;
    return true;
  }

  private recomputeTouchStick(): void {
    const dx = this.joystickCurX - this.joystickOriginX;
    const dy = this.joystickCurY - this.joystickOriginY;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-4) {
      this.touchStickX = 0;
      this.touchStickY = 0;
      return;
    }

    const clampedDist = Math.min(JOYSTICK_MAX_RADIUS, dist);
    this.joystickCurX = this.joystickOriginX + (dx / dist) * clampedDist;
    this.joystickCurY = this.joystickOriginY + (dy / dist) * clampedDist;

    const rawNorm = clampedDist / JOYSTICK_MAX_RADIUS;
    if (rawNorm <= JOYSTICK_DEAD_ZONE) {
      this.touchStickX = 0;
      this.touchStickY = 0;
      return;
    }

    // Smooth remapping from [deadZone..1] -> [0..1]
    const scaled = (rawNorm - JOYSTICK_DEAD_ZONE) / (1 - JOYSTICK_DEAD_ZONE);
    this.touchStickX = (dx / dist) * scaled;
    // Screen -Y (dragging thumb up) -> +stickY (moving forward toward rim)
    this.touchStickY = (-dy / dist) * scaled;
  }

  public handleTouchButtonDown(
    button: TouchButtonId,
    pointerId: number,
    nowMs: number,
    currentActionKind: ActionButtonKind = 'shoot',
  ): boolean {
    if (this.buttonPointers[button] !== null) return false;
    this.buttonPointers[button] = pointerId;

    if (button === 'shoot') {
      this.touchShootDownTimeMs = nowMs;
      if (currentActionKind === 'dunk' || currentActionKind === 'layup') {
        this.pendingDriveTrigger = true;
        this.shootActionConsumedByDrive = true;
      } else {
        this.shootActionConsumedByDrive = false;
      }
    } else if (button === 'fint') {
      this.pendingFint = true;
    } else if (button === 'ball') {
      this.pendingBallCall = true;
    } else if (button === 'block') {
      this.pendingBlock = true;
    } else if (button === 'steal') {
      this.pendingSteal = true;
    }
    return true;
  }

  public handleTouchButtonUp(
    button: TouchButtonId,
    pointerId: number,
    nowMs: number,
  ): boolean {
    if (this.buttonPointers[button] !== pointerId) return false;
    this.buttonPointers[button] = null;

    if (button === 'shoot') {
      if (this.shootActionConsumedByDrive) {
        this.shootActionConsumedByDrive = false;
        return true;
      }
      const dur = Math.max(0, nowMs - this.touchShootDownTimeMs);
      if (dur < PUMP_FAKE_TAP_THRESHOLD_MS) {
        this.pendingPumpFake = true;
      } else {
        this.pendingShootRelease = true;
        this.pendingShootReleaseMs = dur;
      }
    }
    return true;
  }

  public handlePointerCancelOrLeave(pointerId: number, nowMs: number): void {
    this.handleJoystickPointerUp(pointerId);
    for (const btn of ALL_TOUCH_BUTTONS) {
      if (this.buttonPointers[btn] === pointerId) {
        this.handleTouchButtonUp(btn, pointerId, nowMs);
      }
    }
  }

  public handleKeyDown(
    code: string,
    repeat: boolean,
    nowMs: number,
    currentActionKind: ActionButtonKind = 'shoot',
  ): void {
    this.keys.add(code);
    if (repeat) return;

    if (this.defenseMode) {
      if (code === 'Space') {
        this.pendingBlock = true;
      } else if (code === 'KeyE' || code === 'KeyQ') {
        this.pendingSteal = true;
      } else if (code === 'KeyC') {
        this.pendingCameraCycle = true;
      }
      return;
    }

    if (code === 'Space') {
      if (!this.keyShootDown) {
        this.keyShootDown = true;
        this.keyShootDownTimeMs = nowMs;
        if (currentActionKind === 'dunk' || currentActionKind === 'layup') {
          this.pendingDriveTrigger = true;
          this.shootActionConsumedByDrive = true;
        } else {
          this.shootActionConsumedByDrive = false;
        }
      }
    } else if (code === 'KeyE' || code === 'KeyQ') {
      this.pendingFint = true;
    } else if (code === 'KeyF') {
      this.pendingBallCall = true;
    } else if (code === 'KeyC') {
      this.pendingCameraCycle = true;
    }
  }

  public handleKeyUp(code: string, nowMs: number): void {
    this.keys.delete(code);
    if (this.defenseMode) {
      this.keyShootDown = false;
      this.shootActionConsumedByDrive = false;
      return;
    }
    if (code === 'Space' && this.keyShootDown) {
      this.keyShootDown = false;
      if (this.shootActionConsumedByDrive) {
        this.shootActionConsumedByDrive = false;
        return;
      }
      const dur = Math.max(0, nowMs - this.keyShootDownTimeMs);
      if (dur < PUMP_FAKE_TAP_THRESHOLD_MS) {
        this.pendingPumpFake = true;
      } else {
        this.pendingShootRelease = true;
        this.pendingShootReleaseMs = dur;
      }
    }
  }

  public handleMouseDown(
    button: number,
    nowMs: number,
    currentActionKind: ActionButtonKind = 'shoot',
  ): void {
    if (this.defenseMode) {
      if (button === 0) {
        this.pendingBlock = true;
      } else if (button === 2) {
        this.pendingSteal = true;
      }
      return;
    }

    if (button === 0 && !this.mouseShootDown) {
      this.mouseShootDown = true;
      this.mouseShootDownTimeMs = nowMs;
      if (currentActionKind === 'dunk' || currentActionKind === 'layup') {
        this.pendingDriveTrigger = true;
        this.shootActionConsumedByDrive = true;
      } else {
        this.shootActionConsumedByDrive = false;
      }
    } else if (button === 2) {
      this.pendingFint = true;
    }
  }

  public handleMouseUp(button: number, nowMs: number): void {
    if (this.defenseMode) {
      this.mouseShootDown = false;
      this.shootActionConsumedByDrive = false;
      return;
    }
    if (button === 0 && this.mouseShootDown) {
      this.mouseShootDown = false;
      if (this.shootActionConsumedByDrive) {
        this.shootActionConsumedByDrive = false;
        return;
      }
      const dur = Math.max(0, nowMs - this.mouseShootDownTimeMs);
      if (dur < PUMP_FAKE_TAP_THRESHOLD_MS) {
        this.pendingPumpFake = true;
      } else {
        this.pendingShootRelease = true;
        this.pendingShootReleaseMs = dur;
      }
    }
  }

  public consumeFrame(nowMs: number): InputFrameSnapshot {
    // Combine keyboard WASD / Arrows with virtual touch stick
    let keyX = 0;
    let keyY = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) keyX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) keyX += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) keyY += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) keyY -= 1;

    let stickX = this.touchStickX;
    let stickY = this.touchStickY;
    if (keyX !== 0 || keyY !== 0) {
      const kLen = Math.hypot(keyX, keyY);
      stickX = Math.max(-1, Math.min(1, stickX + keyX / kLen));
      stickY = Math.max(-1, Math.min(1, stickY + keyY / kLen));
      const total = Math.hypot(stickX, stickY);
      if (total > 1) {
        stickX /= total;
        stickY /= total;
      }
    }

    const sprintHeld =
      this.buttonPointers.sprint !== null ||
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight');

    const guardHeld =
      this.defenseMode &&
      (this.buttonPointers.guard !== null ||
        this.keys.has('KeyF') ||
        this.keys.has('ControlLeft') ||
        this.keys.has('ControlRight'));

    // Determine active shoot hold duration across touch, Space, or LMB
    let shootHoldMs = 0;
    if (!this.defenseMode && !this.shootActionConsumedByDrive) {
      if (this.buttonPointers.shoot !== null) {
        shootHoldMs = Math.max(shootHoldMs, nowMs - this.touchShootDownTimeMs);
      }
      if (this.keyShootDown) {
        shootHoldMs = Math.max(shootHoldMs, nowMs - this.keyShootDownTimeMs);
      }
      if (this.mouseShootDown) {
        shootHoldMs = Math.max(shootHoldMs, nowMs - this.mouseShootDownTimeMs);
      }
    }

    const shootAnyHeld =
      !this.defenseMode &&
      (this.buttonPointers.shoot !== null || this.keyShootDown || this.mouseShootDown) &&
      !this.shootActionConsumedByDrive;
    const isChargingShot = shootAnyHeld && shootHoldMs >= PUMP_FAKE_TAP_THRESHOLD_MS;

    const snap: InputFrameSnapshot = {
      stickX,
      stickY,
      sprintHeld,
      isChargingShot,
      shootHoldMs,
      pumpFakeEdge: this.pendingPumpFake,
      shootReleaseEdge: this.pendingShootRelease,
      shootReleaseHoldMs: this.pendingShootReleaseMs,
      driveTriggerEdge: this.pendingDriveTrigger,
      fintEdge: this.pendingFint,
      ballCallEdge: this.pendingBallCall,
      cameraCycleEdge: this.pendingCameraCycle,
      guardHeld,
      blockEdge: this.pendingBlock,
      stealEdge: this.pendingSteal,
      joystick: {
        active: this.joystickPointerId !== null,
        originX: this.joystickOriginX,
        originY: this.joystickOriginY,
        knobX: this.joystickCurX,
        knobY: this.joystickCurY,
        stickX: this.touchStickX,
        stickY: this.touchStickY,
      },
      sprintPointerActive: this.buttonPointers.sprint !== null,
      shootPointerActive: this.buttonPointers.shoot !== null,
      guardPointerActive: this.buttonPointers.guard !== null,
    };

    // Consume all one-shot edges
    this.pendingPumpFake = false;
    this.pendingShootRelease = false;
    this.pendingShootReleaseMs = 0;
    this.pendingDriveTrigger = false;
    this.pendingFint = false;
    this.pendingBallCall = false;
    this.pendingCameraCycle = false;
    this.pendingBlock = false;
    this.pendingSteal = false;

    return snap;
  }
}
