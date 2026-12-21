// Web only. Render from a verified workspace membership and rebuild on account changes.
import 'package:flutter/material.dart';
import 'package:web/web.dart' as web;

class RarAiButton extends StatelessWidget {
  const RarAiButton({super.key, required this.canManageWorkspace});

  final bool canManageWorkspace;

  @override
  Widget build(BuildContext context) {
    if (!canManageWorkspace) return const SizedBox.shrink();
    return OutlinedButton.icon(
      icon: const Icon(Icons.open_in_new),
      label: const Text('RAR-AI'),
      onPressed: () {
        web.window.open('https://rar-ai.sunmark.workers.dev/chat#smartdocs',
            '_blank', 'noopener,noreferrer');
      },
    );
  }
}
