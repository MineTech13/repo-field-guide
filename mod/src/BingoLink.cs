using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using Photon.Pun;
using UnityEngine;
using Hashtable = ExitGames.Client.Photon.Hashtable;

namespace RepoFieldGuide.Companion
{
    /// <summary>
    /// Passes bingo cards between companions through the game's own network, as a player
    /// property on your own player. The content is encrypted by the website: the mod can't
    /// read it, and it has no effect on the game. Players without the mod ignore it.
    /// </summary>
    internal static class BingoLink
    {
        private const string Property = "rfgBingo";
        /// <summary>The page re-sends its state every 20 s; after this long without, it's gone.</summary>
        private const double ExpirySeconds = 150;

        private static readonly Regex Format = new Regex("^[a-f0-9]{32}\\|[a-f0-9]{16}\\|[A-Za-z0-9+/=]{1,30000}$", RegexOptions.Compiled);

        private static float nextPublish;
        private static float noPageSince;
        /// <summary>Your own state while a page is feeding it, else null.</summary>
        private static string mine;

        // Photon refuses strings over 32767 bytes, so stay under it.
        public static bool Valid(string state) => state != null && state.Length < 30100 && Format.IsMatch(state);

        /// <summary>Main thread, every frame.</summary>
        public static void Tick(LocalServer server)
        {
            if (Time.unscaledTime < nextPublish) return;
            nextPublish = Time.unscaledTime + 1f;

            // A page holds an event stream open while it's there; allow short reconnects.
            if (server != null && server.Streams > 0) noPageSince = 0f;
            else if (noPageSince == 0f) noPageSince = Time.unscaledTime;
            bool pageThere = server != null && (noPageSince == 0f || Time.unscaledTime - noPageSince < 10f);

            mine = Plugin.Instance.BingoSync.Value && pageThere && (DateTime.UtcNow - server.BingoAt).TotalSeconds < ExpirySeconds ? server.BingoState : null;

            if (!PhotonNetwork.InRoom) return;
            var current = PhotonNetwork.LocalPlayer.CustomProperties[Property] as string;
            if (current != mine) PhotonNetwork.LocalPlayer.SetCustomProperties(new Hashtable { { Property, mine } });
        }

        /// <summary>For the live link: everyone else on the same card. Null outside a multiplayer lobby.</summary>
        public static Dictionary<string, object> State()
        {
            if (!Plugin.Instance.BingoSync.Value || !PhotonNetwork.InRoom || PhotonNetwork.OfflineMode) return null;
            var room = mine == null ? "" : mine.Substring(0, 32);
            var peers = new List<object>();
            if (mine != null)
            {
                foreach (var player in PhotonNetwork.PlayerListOthers)
                {
                    var state = player.CustomProperties[Property] as string;
                    if (!Valid(state) || !state.StartsWith(room, StringComparison.Ordinal)) continue;
                    var parts = state.Split('|');
                    peers.Add(new Dictionary<string, object> { ["tag"] = parts[1], ["data"] = parts[2] });
                }
            }
            return new Dictionary<string, object>
            {
                ["room"] = room,
                ["players"] = PhotonNetwork.CurrentRoom.PlayerCount,
                ["peers"] = peers,
            };
        }
    }
}
