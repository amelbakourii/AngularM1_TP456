import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../shared/services/auth.service';
import { FriendService } from '../../shared/services/friend.service';
import { AudioBackgroundComponent } from '../audio-background/audio-background';
import { PlayerBarComponent } from '../player-bar/player-bar';

/** Composant racine : fond animé, menu de navigation, zone d'affichage des pages et lecteur global. */
@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, AudioBackgroundComponent, PlayerBarComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class AppComponent {
  // Public : utilisé dans le template pour adapter le menu (connecté / déconnecté).
  readonly auth = inject(AuthService);
  // Pastille du menu « Amis » : nombre d'invitations reçues (chargées dès la connexion).
  readonly friends = inject(FriendService);
  private readonly router = inject(Router);

  /** Supprime la session locale puis renvoie vers la page de connexion. */
  logout(): void {
    this.auth.logout();
    void this.router.navigateByUrl('/login');
  }
}
