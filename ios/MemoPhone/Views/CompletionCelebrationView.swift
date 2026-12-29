import SwiftUI

struct CompletionCelebration: Identifiable, Equatable {
    let id = UUID()
    let recordID: String
    let startedAt: Date
}

/// A small, non-blocking success burst shown right after a record is marked
/// complete: a check badge with a ring of confetti. It respects Reduce Motion
/// and never intercepts touches.
struct CompletionCelebrationView: View {
    let recordID: String
    let startedAt: Date

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let particles = ConfettiParticle.burst

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 60.0, paused: false)) { timeline in
            let elapsed = max(0, timeline.date.timeIntervalSince(startedAt))
            let progress = min(max(elapsed / 1.35, 0), 1)
            GeometryReader { geo in
                let center = CGPoint(x: geo.size.width / 2, y: min(geo.size.height * 0.30, 235))
                ZStack {
                    if !reduceMotion {
                        Canvas { context, _ in
                            drawConfetti(context: &context, center: center, progress: progress)
                        }
                        .allowsHitTesting(false)
                    }
                    badge(progress: progress)
                        .position(x: center.x, y: center.y)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .allowsHitTesting(false)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("已完成 \(recordID)")
        .accessibilityIdentifier("completionCelebration")
    }

    private func badge(progress: Double) -> some View {
        let scale: Double
        if reduceMotion {
            scale = 1
        } else if progress < 0.28 {
            let t = progress / 0.28
            scale = 0.55 + 0.55 * (1 - pow(1 - t, 3))
        } else {
            scale = 1.1 - 0.1 * min(1, (progress - 0.28) / 0.22)
        }
        let opacity: Double
        if progress < 0.08 {
            opacity = progress / 0.08
        } else if progress > 0.72 {
            opacity = max(0, (1 - progress) / 0.28)
        } else {
            opacity = 1
        }

        return VStack(spacing: 6) {
            ZStack {
                Circle()
                    .fill(
                        LinearGradient(
                            colors: [MemoTheme.accent, MemoTheme.accent.opacity(0.72)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                Circle()
                    .stroke(Color.white.opacity(0.45), lineWidth: 2)
                    .padding(5)
                Image(systemName: "checkmark")
                    .font(.system(size: 26, weight: .bold))
                    .foregroundStyle(.white)
            }
            .frame(width: 62, height: 62)
            .shadow(color: MemoTheme.accent.opacity(0.32), radius: 14, x: 0, y: 6)

            Text("已完成")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.primary)
                .padding(.horizontal, 11)
                .padding(.vertical, 4)
                .background(.ultraThinMaterial, in: Capsule())

            Text(recordID)
                .font(.caption2.monospaced())
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
        .scaleEffect(CGFloat(scale))
        .opacity(opacity)
    }

    private func drawConfetti(context: inout GraphicsContext, center: CGPoint, progress: Double) {
        for particle in particles {
            let local = max(0, min(1, (progress - particle.delay) / max(0.01, 1 - particle.delay)))
            if local <= 0 { continue }
            let eased = 1 - pow(1 - local, 2.6)
            let dx = CGFloat(cos(particle.angle)) * particle.distance * CGFloat(eased)
            let dy = CGFloat(sin(particle.angle)) * particle.distance * CGFloat(eased)
            let x = center.x + dx + particle.drift * CGFloat(local)
            let y = center.y + dy + particle.gravity * CGFloat(local * local)
            let opacity = local < 0.72 ? 1 : max(0, (1 - local) / 0.28)

            var piece = context
            piece.opacity = opacity
            piece.translateBy(x: x, y: y)
            piece.rotate(by: .radians(particle.rotation + particle.spin * local))
            let rect = CGRect(
                x: -particle.size.width / 2,
                y: -particle.size.height / 2,
                width: particle.size.width,
                height: particle.size.height
            )
            let path: Path
            switch particle.shape {
            case 1:
                path = Path(ellipseIn: rect)
            case 2:
                path = Path(roundedRect: rect, cornerRadius: min(rect.width, rect.height) / 2)
            default:
                path = Path(roundedRect: rect, cornerRadius: 1.2)
            }
            piece.fill(path, with: .color(particle.color))
        }
    }
}

private struct ConfettiParticle {
    let angle: Double
    let distance: CGFloat
    let size: CGSize
    let color: Color
    let rotation: Double
    let spin: Double
    let delay: Double
    let gravity: CGFloat
    let drift: CGFloat
    let shape: Int

    static let burst: [ConfettiParticle] = {
        let palette: [Color] = [
            MemoTheme.accent,
            Color(red: 1.0, green: 0.62, blue: 0.25),
            Color(red: 1.0, green: 0.80, blue: 0.28),
            Color(red: 0.96, green: 0.38, blue: 0.48),
            Color(red: 0.36, green: 0.62, blue: 1.0),
            Color(red: 0.42, green: 0.78, blue: 0.48),
            Color(red: 0.67, green: 0.48, blue: 0.95),
        ]
        var state: UInt64 = 0x5EEDC0DE20261223
        func next() -> Double {
            state = state &* 6364136223846793005 &+ 1442695040888963407
            return Double((state >> 33) & 0x7FFF_FFFF) / Double(0x7FFF_FFFF)
        }
        var result: [ConfettiParticle] = []
        for index in 0..<24 {
            let angle = -Double.pi * 0.95 + next() * Double.pi * 1.9
            let distance = 58 + next() * 92
            let width = 5 + next() * 4
            let height = 8 + next() * 6
            result.append(ConfettiParticle(
                angle: angle,
                distance: distance,
                size: CGSize(width: width, height: height),
                color: palette[index % palette.count],
                rotation: next() * Double.pi * 2,
                spin: (next() - 0.5) * 9,
                delay: next() * 0.10,
                gravity: 46 + next() * 52,
                drift: (next() - 0.5) * 36,
                shape: index % 4 == 0 ? 1 : (index % 5 == 0 ? 2 : 0)
            ))
        }
        return result
    }()
}
